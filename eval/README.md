# Eval Vision RESCOOKER AI

Harness untuk membandingkan prompt vision **v1** (produksi saat ini) dan **v2** (kandidat) pada foto yang sama.

Yang diukur:

- **Recall**: berapa banyak bahan ground truth yang ditemukan.
- **Precision**: berapa banyak deteksi yang benar-benar cocok dengan ground truth.
- **Raw precision**: precision sebelum guard lexicon membuang item non-pangan.
- **Blocked**: item yang dibuang guard karena terdeteksi non-pangan.
- **Unknown**: item yang tidak ada di lexicon; di aplikasi masuk "Perlu dicek".
- **Non-food FP**: pada foto non-pangan, berapa gambar yang tetap menghasilkan item.
- **Latency** dan **token** dari `usageMetadata`.

## Setup

Tidak perlu dependency tambahan. Node 20+ (fetch bawaan).

```bash
export GEMINI_API_KEY="..."
```

Opsional: ImageMagick (`magick`) dipakai untuk mengecilkan foto ke 1280px seperti aplikasi. Tanpa ImageMagick, harness memakai file asli.

Untuk menguji harness tanpa memanggil Google, arahkan `GEMINI_API_BASE` ke server mock lokal yang mengembalikan bentuk respons Gemini. Default-nya endpoint Google.

### InferHub

```bash
export INFERHUB_API_KEY="sk-airo-..."
node eval/run.js --provider inferhub --model gemini-3.8-flash
```

Harness memakai endpoint OpenAI-compatible `POST /v1/chat/completions` dengan gambar sebagai data URI. `response_format` dicoba berurutan: `json_schema`, lalu `json_object`, lalu tanpa format.

Model yang disarankan untuk dibandingkan:

| Model | Catatan |
|---|---|
| `gemini-3.8-flash` | Baseline utama |
| `qwen3.8-omni-flash` | Kandidat bahan Asia, harga rendah |
| `claude-sonnet-5-5` | Quality ceiling |
| `glm-5.3` | Budget stabil |
| `glm-4.6v` | Floor ultra-murah |

Untuk mock InferHub, arahkan `INFERHUB_API_BASE` ke server lokal, misalnya `http://127.0.0.1:PORT/v1`.

## Menambah foto

Ground truth starter berisi 15 foto dari Wikimedia Commons: 9 foto satu bahan, 3 foto campuran dengan ground truth parsial, dan 3 kontrol negatif. Atribusi ada di `eval/images/ATTRIBUTION.md`.

1. Taruh foto di `eval/images/`.
2. Isi `eval/ground-truth.json` (contoh lengkap di `ground-truth.example.json`).

Format:

```json
{
  "model": "gemini-3-flash-preview",
  "images": [
    {
      "file": "kangkung-tempe.jpg",
      "expected": ["kangkung", "tempe"],
      "nonFood": false,
      "notes": "cahaya redup"
    },
    {
      "file": "isi-kulkas.jpg",
      "expected": [
        "telur",
        { "name": "sawi", "aliases": ["sawi hijau"] },
        "tomat"
      ],
      "nonFood": false
    },
    {
      "file": "meja-sayur.jpg",
      "expected": ["wortel", "paprika"],
      "partial": true,
      "nonFood": false,
      "notes": "foto campuran; hanya item utama yang dicatat"
    },
    {
      "file": "mobil.jpg",
      "expected": [],
      "nonFood": true,
      "notes": "kontrol negatif"
    }
  ]
}
```

`expected` boleh string atau `{ name, aliases }`. Pencocokan memakai containment setelah normalisasi, jadi `telur` cocok dengan `Telur Ayam`.

`partial: true` menandai ground truth yang tidak lengkap. Recall tetap dihitung, tapi deteksi tambahan tidak dihitung sebagai precision.

## Menjalankan

```bash
# cek logika tanpa API
npm run eval:selftest

# validasi ground truth + file, tanpa request
npm run eval:dry

# bandingkan v1 dan v2
npm run eval

# lewat InferHub
node eval/run.js --provider inferhub --model qwen3.8-omni-flash

# hanya v2, 10 foto pertama, resolusi asli
node eval/run.js --prompt v2 --limit 10 --max-dim 0

# model lain
node eval/run.js --model gemini-3-flash-preview
```

Opsi lengkap: `node eval/run.js --help`.

## Output

- `eval/results/<timestamp>.json`: hasil per gambar + ringkasan + token + (opsional) teks mentah model.
- `eval/results/<timestamp>.md`: tabel ringkasan untuk dibagikan.

## Cara membaca hasil

- **Recall rendah** → model melewatkan bahan. Kandidat perbaikan: resolusi lebih tinggi, multi-foto, instruksi enumerasi.
- **Raw precision rendah / blocked tinggi** → model mengarang objek non-pangan. Kandidat perbaikan: food-only gate, prompt v2.
- **Unknown tinggi** → lexicon kurang lengkap atau model memakai nama yang tidak lazim. Tambah entri di `assets/food-lexicon.js`.
- **Non-food FP > 0** → model tetap menghasilkan item pada foto non-pangan. Cek apakah guard membuangnya (`postGuardNonFoodFP`).
- **Latency/token naik** → tradeoff resolusi atau prompt yang lebih panjang.

## Catatan

- Foto dan hasil eval tidak di-commit (lihat `.gitignore`).
- Jangan menaruh API key di repo. Gunakan environment variable.
- Guard di harness meniru `classifyIngredient()` dari `index.html`, termasuk longest match dan alias. Jika logika itu berubah, ubah juga `eval/lib/lexicon.js`.
- v1 dan v2 memakai schema berbeda. v1 meminta `weightKg`/`priceIdr`/`shelfLife`; v2 tidak.
