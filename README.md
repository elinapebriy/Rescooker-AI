# Rescooker-AI

Web app untuk memindai bahan dapur, mengurutkan mana yang harus dimasak duluan, lalu menawarkan resep atau titik donasi. Satu file HTML, tanpa framework.

## Menjalankan

CSS sudah ter-commit, jadi tidak perlu build untuk demo:

```bash
python -m http.server 8000
```

Buka `http://localhost:8000`. Jangan pakai `file://`, kamera dan geolocation butuh HTTP.

## Konfigurasi AI

Ada dua jalur AI: scan vision dan pembuatan resep.

**Scan vision** memakai Cloudflare Worker. Prompt dan schema ada di Worker, browser tidak pegang API key. Default Worker app adalah `https://rescooker-tts.blushing-angle.workers.dev`, dengan provider vision InferHub dan model `zai/glm-4.6v`.

**Resep** juga lewat Worker dan InferHub, jadi browser tidak butuh API key. Model recipe-nya `ag/gemini-3.8-flash-high`. Kalau Worker gagal, app menampilkan resep contoh dan tidak membuka modal API key.

Untuk override lokal atau ganti Worker, pakai:

```js
localStorage.setItem('rescooker.workerUrl', 'https://worker.domainmu.dev');
location.reload();
```

Tanpa Worker, scan memakai API key langsung. Kalau Worker gagal di tengah jalan, app menampilkan error dan tidak membuka modal API key.

## Build CSS

```bash
npm install
npm run build:css
```

Sumber: `src/tailwind.css`. Output: `assets/tailwind.css`. Konfigurasi: `tailwind.config.js`.

Jalankan ulang setiap kali menambah class Tailwind baru di `index.html`.

## Struktur

| Path | Isi |
|---|---|
| `index.html` | Aplikasi, UI plus logika |
| `assets/tailwind.css` | Hasil build Tailwind |
| `assets/phosphor/` | Ikon Phosphor lokal |
| `assets/fonts/` | Font Poppins, Newsreader, JetBrains Mono |
| `assets/food-lexicon.js` | Kamus bahan dan daftar non-pangan |
| `eval/` | Harness eval vision |
| `scripts/audit-candidates.js` | Audit kandidat bahan dari resep dan TKPI |
| `worker/` | Cloudflare Worker untuk TTS, vision proxy, dan recipe proxy |
| `src/tailwind.css` | Sumber direktif Tailwind |
| `tailwind.config.js` | Tema warna dan font |

## Eval vision

Ground truth starter ada 15 foto dari Wikimedia Commons: 9 foto satu bahan, 3 foto campuran dengan ground truth parsial, dan 3 kontrol negatif. Atribusi ada di `eval/images/ATTRIBUTION.md`.

```bash
npm run eval:selftest   # cek logika tanpa API
npm run eval:dry        # validasi ground truth plus resize
GEMINI_API_KEY=... npm run eval
INFERHUB_API_KEY=... node eval/run.js --provider inferhub --model zai/glm-4.6v
```

Opsi lain ada di `node eval/run.js --help`. Detail ground truth dan metrik ada di `eval/README.md`.

## Audit kandidat bahan

Script ini mengambil bahan dari dataset resep dan TKPI, lalu membandingkannya dengan kamus sekarang. Outputnya untuk review manual.

```bash
npm run audit:candidates -- --limit 2000
```

Output di folder `audit/`:

- `candidates.csv`: kandidat bahan, frekuensi, status kamus, dan usulan kanonis.
- `tkpi.csv`: nama TKPI dan status kamus.
- `summary.json`: ringkasan jumlah resep, unknown, dan blocked.

Bisa pakai file lokal:

```bash
node scripts/audit-candidates.js --recipes lokal.jsonl --tkpi lokal.json
```

Sumber default `Sultannn/id_recipe` berlisensi MIT. TKPI 2020 dokumen pemerintah, cek lisensinya sebelum redistribusi. Folder `audit/` diabaikan git.

## Worker

Worker menangani TTS, vision proxy, dan recipe proxy. Endpoint:

| Endpoint | Fungsi |
|---|---|
| `POST /api/vision` | Scan bahan, memakai InferHub atau Gemini |
| `POST /api/recipe` | Generate resep dengan prompt safety via InferHub |
| `GET /api/tts` | Text to speech dengan cache |
| `GET /health` | Status provider |

App memakai default Worker `https://rescooker-tts.blushing-angle.workers.dev`. Bisa dioverride dengan `rescooker.workerUrl` untuk deployment berbeda.

Worker memasang rate limit strict per IP dengan SQLite-backed Durable Object: 10 request per menit untuk vision, 6 untuk recipe, dan 30 untuk TTS. Request di atas limit mendapat `429` dengan header `Retry-After`.

Menjalankan lokal:

```bash
cd worker
cp .dev.vars.example .dev.vars
npx wrangler dev --config wrangler.toml
```

Mode lokal memakai `TTS_PROVIDER=mock`, jadi TTS menghasilkan WAV hening. Vision lokal butuh `INFERHUB_API_KEY` di `.dev.vars`, atau pindah ke `VISION_PROVIDER=gemini` dengan Gemini key.

Deploy dan secret ada di `worker/README.md`.

## Catatan perilaku

**Scan.** Foto diproses maksimal 1280px. Foto gelap, terang, blur, atau terlalu kecil diberi peringatan dengan opsi tetap lanjut. Bisa tambah beberapa foto, hasilnya digabung dan didedupe. Scan bisa dibatalkan, error punya tombol coba lagi tanpa pilih foto ulang.

**Bahan.** Input manual divalidasi lewat `assets/food-lexicon.js`. Matching memakai longest match, jadi `sawi sendok` dan `kacang tanah` tidak tertelan kata non-pangan. Kamus berisi 454 bahan dan 84 alias; 146 bahan baru datang dari audit resep, TKPI, umbi, dan bahan umum Indonesia. Varian tomat dipetakan ke `Tomat`. Bahan yang tidak dikenali ditandai "Perlu dicek" dan tidak dipakai sampai dikonfirmasi. Nama bisa dikoreksi lewat tombol pensil, dan bahan hasil foto menampilkan confidence.

**Dampak.** Angka berat, harga, dan CO₂ adalah estimasi AI. Dihitung hanya dari bahan yang dicentang di modal konfirmasi.

**Donasi.** Data food bank masih `verified: false`. Konfirmasi dulu sebelum dipakai, dan jangan tampilkan sebagai donasi real-time.

**Suara.** Panduan suara memilih voice `id-ID`. Kalau tidak ada, app berhenti dan memberi peringatan, bukan memakai voice default. Simbol seperti `< 24 jam` dan `Rp` dinormalisasi sebelum dibacakan. Dikte butuh `SpeechRecognition` bahasa Indonesia.

**Aset.** Font, ikon, dan Tailwind lokal. Tidak ada request ke CDN font atau ikon.
