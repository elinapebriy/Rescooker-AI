# Rescooker-AI

Prototipe MVP RESCOOKER AI: web app responsif untuk memindai bahan pangan, mengurutkan prioritas kesegaran, lalu menawarkan resep penyelamat atau titik penyaluran.

## Menjalankan

CSS sudah ter-commit, jadi tidak perlu build untuk demo:

```bash
python -m http.server 8000
```

Buka `http://localhost:8000`. Gunakan HTTP, bukan `file://`, agar kamera dan geolocation berjalan normal.

## API key

Klik tombol **API Key** di header, lalu masukkan Gemini API key. Key disimpan di `sessionStorage` tab dan tidak ikut ter-commit. Ini konfigurasi demo lokal; untuk deployment publik, ganti dengan proxy server-side.

## Build CSS

```bash
npm install
npm run build:css
```

- Sumber: `src/tailwind.css`
- Konfigurasi: `tailwind.config.js`
- Output: `assets/tailwind.css`

Jalankan ulang `npm run build:css` setiap kali menambah class Tailwind baru di `index.html`.

## Struktur

| Path | Isi |
|---|---|
| `index.html` | Aplikasi (UI + logika) |
| `assets/tailwind.css` | Hasil build Tailwind |
| `assets/phosphor/` | Ikon Phosphor lokal (regular, bold, fill) |
| `assets/fonts/` | Font lokal (Poppins, Newsreader, JetBrains Mono) + `fonts.css` |
| `assets/food-lexicon.js` | Daftar bahan pangan dan frasa non-pangan untuk validasi |
| `eval/` | Harness eval prompt vision v1 vs v2 |
| `scripts/audit-candidates.js` | Audit kandidat bahan dari resep dan TKPI |
| `src/tailwind.css` | Sumber direktif Tailwind |
| `tailwind.config.js` | Tema warna dan font |

## Eval vision

```bash
npm run eval:selftest   # cek logika tanpa API
npm run eval:dry        # validasi ground truth + resize
GEMINI_API_KEY=... npm run eval
INFERHUB_API_KEY=... node eval/run.js --provider inferhub --model gemini-3.8-flash
```

Detail format ground truth dan metrik ada di `eval/README.md`.

## Audit kandidat bahan

Script ini mengambil bahan dari dataset resep dan TKPI, lalu membandingkannya dengan kamus saat ini. Output dipakai untuk review manual, bukan untuk mengubah aplikasi otomatis.

```bash
npm run audit:candidates -- --limit 2000
```

Output di `audit/`:

- `candidates.csv`: kandidat bahan, nama kanonis, frekuensi, status sekarang, dan usulan bahan terdekat.
- `tkpi.csv`: nama TKPI beserta kategori dan status kamus.
- `summary.json`: ringkasan jumlah resep, bahan, unknown, dan blocked.

Sumber lokal:

```bash
node scripts/audit-candidates.js --recipes lokal.jsonl --tkpi lokal.json
node scripts/audit-candidates.js --no-tkpi --limit 500
node scripts/audit-candidates.js --limit 2000 --gaps-only
```

Sumber default: `Sultannn/id_recipe` (MIT) dan TKPI 2020. Cek ulang lisensi TKPI sebelum redistribusi. Folder `audit/` diabaikan git.

## Catatan

- Input manual divalidasi terhadap `assets/food-lexicon.js`; bahan non-pangan ditolak. Tambah entri jika ada bahan lokal yang belum dikenali.
- Matching memakai aturan longest match: frasa makanan yang lebih panjang menang atas kata non-makanan yang lebih pendek. Contoh `sawi sendok` dan `kacang tanah` sekarang aman.
- 146 bahan baru dan 79 alias ditambahkan dari audit resep, TKPI, umbi, dan bahan umum Indonesia.
- Hasil foto yang tidak dikenali ditandai "Perlu dicek" dan tidak dipakai untuk resep, donasi, atau hitungan dampak sampai dikonfirmasi.
- Foto bisa ditambah dari preview; hasil tiap foto digabung dan bahan dengan nama sama didedupe.
- Scan bisa dibatalkan, dan error jaringan atau timeout punya tombol "Coba lagi" tanpa perlu memilih foto ulang.
- Foto diproses maksimal 1280px. Foto yang terlalu gelap, terlalu terang, blur, atau terlalu kecil diberi peringatan sebelum dikirim, dengan opsi "Tetap lanjut".
- Bahan hasil foto menampilkan keyakinan model. Nama bisa dikoreksi lewat tombol pensil.
- Tombol "Tambah bahan" mengarahkan ke input manual untuk bahan yang terlewat dari foto.
- Dampak dihitung hanya dari bahan yang dicentang di modal konfirmasi, bukan semua bahan di daftar.
- Satu resep ditampilkan pada satu waktu; tombol "Resep lain" untuk berganti. Ringkasan dampak ada di bawah action deck.
- Data food bank masih bertanda `verified: false`; konfirmasi nama, jam, dan syarat terima sebelum dipakai.
- Angka berat, harga, dan emisi di ledger dampak adalah estimasi AI, bukan pengukuran.
- Font, ikon, dan Tailwind sudah dilokalkan; tidak ada request ke CDN font/ikon.
