# TTS Worker

Cloudflare Worker minimal untuk suara bahasa Indonesia.

## Endpoint

```http
GET /api/tts?text=Sisa+kurang+dari+24+jam&voice=id-ID-GadisNeural
GET /health
```

Response sukses:

```http
200 OK
Content-Type: audio/mpeg
Cache-Control: public, max-age=31536000, immutable
```

Response gagal:

```json
{ "error": "text_required" }
```

## Mode lokal

```bash
cd worker
cp .dev.vars.example .dev.vars
npx wrangler dev --config wrangler.toml
```

Default `.dev.vars.example` memakai `TTS_PROVIDER=mock`, jadi endpoint mengembalikan WAV hening. Ini cukup untuk menguji cache, CORS, dan alur app tanpa kredensial.

Tes unit:

```bash
npm run worker:test
```

Tes endpoint lokal:

```bash
cd worker
curl "http://127.0.0.1:8787/health"
curl "http://127.0.0.1:8787/api/tts?text=Sisa%20%3C%2024%20jam" -o /tmp/tts.wav
file /tmp/tts.wav
```

## Azure yang dibutuhkan

Yang diperlukan adalah resource **Azure AI Speech** atau **Cognitive Services Speech**, bukan Azure OpenAI.

- Azure subscription.
- Resource Speech dengan pricing tier F0 atau S0.
- `KEY 1` atau `KEY 2` dari menu **Keys and Endpoint**.
- `Location/Region` resource, misalnya `southeastasia`.

Subscription ID dan tenant ID tidak dipakai Worker. Yang dipakai hanya key Speech dan region.

Cek juga ketersediaan voice `id-ID-GadisNeural` di region yang dipilih. Kalau tidak tersedia, pilih region lain atau voice Indonesia lain.

## Azure Speech

Isi `.dev.vars`:

```text
TTS_PROVIDER=azure
AZURE_SPEECH_KEY=...
AZURE_SPEECH_REGION=southeastasia
```

Untuk production, jangan taruh key di `.dev.vars` yang ikut ter-commit. Gunakan secret:

```bash
npx wrangler secret put AZURE_SPEECH_KEY --config wrangler.toml
npx wrangler secret put AZURE_SPEECH_REGION --config wrangler.toml
```

## Recipe proxy

```http
POST /api/recipe
Content-Type: application/json

{
  "ingredients": [
    { "name": "Tempe", "priority": "MEDIUM", "shelfLife": "2-3 hari" }
  ],
  "tool": "Kompor Tunggal & Wajan",
  "timeBudget": "Praktis (20-30 Menit)"
}
```

Aturan:

- Prompt dan aturan resep disimpan di Worker.
- Hanya bahan `HIGH`, `MEDIUM`, atau `SAFE` yang boleh masuk.
- `rescuedItems` divalidasi terhadap bahan yang dikirim.
- Maksimal 30 bahan.
- Provider memakai InferHub dengan model `ag/gemini-3.8-flash-high`.

Config:

```toml
INFERHUB_RECIPE_MODEL = "ag/gemini-3.8-flash-high"
INFERHUB_RECIPE_FALLBACK_MODELS = "ag/gemini-4-hydrogen,zai/glm-5.3-flash"
RECIPE_TIMEOUT_MS = "45000"
```

## Vision proxy

```http
POST /api/vision
Content-Type: application/json

{ "image": "<base64>", "mimeType": "image/jpeg" }
```

Provider vision dipilih lewat `VISION_PROVIDER`:

| Provider | Keterangan |
|---|---|
| `inferhub` | Default. Panggil InferHub dengan model vision seperti `zai/glm-4.6v` |
| `gemini` | Fallback lewat Gemini native dengan `GEMINI_API_KEY` |

Worker mengonversi respons InferHub (OpenAI shape) menjadi shape Gemini, jadi app tidak perlu berubah.

Aturan:

- Worker yang menyimpan prompt dan schema, bukan app.
- MIME yang diterima: `image/jpeg`, `image/png`, `image/webp`.
- Batas base64 default 8.000.000 karakter.
- Kalau provider gagal, response tetap 502 agar app tidak salah membuka modal API key.

Config dan secret InferHub:

```bash
npx wrangler secret put INFERHUB_API_KEY --config wrangler.toml
```

```toml
VISION_PROVIDER = "inferhub"
INFERHUB_MODEL = "zai/glm-4.6v"
INFERHUB_BASE_URL = "https://api.inferhub.dev/v1"
```

Fallback Gemini:

```bash
npx wrangler secret put GEMINI_API_KEY --config wrangler.toml
```

```toml
VISION_PROVIDER = "gemini"
GEMINI_VISION_MODEL = "gemini-3-flash-preview"
MAX_IMAGE_CHARS = "8000000"
```

## Cache R2

Buat bucket:

```bash
npx wrangler r2 bucket create rescooker-tts
```

Aktifkan binding di `wrangler.toml`:

```toml
[[r2_buckets]]
binding = "TTS_BUCKET"
bucket_name = "rescooker-tts"
```

Tanpa binding R2, Worker tetap jalan memakai Cache API. Dengan R2, audio disimpan permanen dan dipakai lintas edge.

## Deploy

```bash
npx wrangler deploy --config wrangler.toml
```

Lalu arahkan custom domain, misalnya:

```text
tts.rescooker.app
```

## Konfigurasi

| Variable | Arti |
|---|---|
| `ALLOWED_ORIGIN` | Daftar origin yang boleh, pisahkan dengan koma |
| `TTS_PROVIDER` | `azure` atau `mock` |
| `TTS_VOICE` | Voice default |
| `ALLOWED_VOICES` | Voice yang boleh diminta |
| `TTS_RATE` | Kecepatan bicara, 0.5 sampai 2 |
| `MAX_CHARS` | Batas panjang teks |
| `VISION_TIMEOUT_MS` | Timeout provider vision, default 120000 |

Rate limit memakai SQLite-backed Durable Object supaya strict dan global:

| Binding | Scope | Limit |
|---|---|---|
| `RATE_LIMIT_DO` | Per IP dan endpoint | Vision 10, recipe 6, TTS 30 per 60 detik |

Kalau limit terlampaui, Worker menjawab `429` dengan header `Retry-After` sesuai sisa window.

## Keamanan

- API key hanya di Worker Secret.
- Voice divalidasi terhadap allowlist.
- Teks dibatasi `MAX_CHARS`.
- Origin dicek untuk request browser.
- `/api/vision`, `/api/recipe`, dan `/api/tts` punya rate limit per IP.
- Jangan log teks lengkap. Log hanya error provider.

## Catatan

- Cache key memakai hash teks, voice, rate, dan provider.
- `mock` menghasilkan WAV hening untuk tes lokal, bukan suara asli.
- App tetap perlu fallback ke browser TTS kalau Worker mengembalikan error.
- Untuk iOS, app perlu melakukan audio unlock pada tap pertama.
