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
| `src/tailwind.css` | Sumber direktif Tailwind |
| `tailwind.config.js` | Tema warna dan font |

## Eval vision

```bash
npm run eval:selftest   # cek logika tanpa API
npm run eval:dry        # validasi ground truth + resize
GEMINI_API_KEY=... npm run eval
```

Detail format ground truth dan metrik ada di `eval/README.md`.

## Catatan

- Input manual divalidasi terhadap `assets/food-lexicon.js`; bahan non-pangan ditolak. Tambah entri jika ada bahan lokal yang belum dikenali.
- Hasil foto yang tidak dikenali ditandai "Perlu dicek" dan tidak dipakai untuk resep, donasi, atau hitungan dampak sampai dikonfirmasi.
- Dampak dihitung hanya dari bahan yang dicentang di modal konfirmasi, bukan semua bahan di daftar.
- Satu resep ditampilkan pada satu waktu; tombol "Resep lain" untuk berganti. Ringkasan dampak ada di bawah action deck.
- Data food bank masih bertanda `verified: false`; konfirmasi nama, jam, dan syarat terima sebelum dipakai.
- Angka berat, harga, dan emisi di ledger dampak adalah estimasi AI, bukan pengukuran.
- Font, ikon, dan Tailwind sudah dilokalkan; tidak ada request ke CDN font/ikon.
