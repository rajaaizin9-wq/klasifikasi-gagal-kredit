# KreditGuard

Prediksi risiko gagal bayar kartu kredit dengan model **Backpropagation Neural Network (BPNN)** yang berjalan **sepenuhnya di browser** melalui **ONNX Runtime Web**.

Situs ini statis: tidak ada backend, database, atau server aplikasi. Permintaan jaringan hanya untuk artifact model (dari GitHub Pages), runtime ONNX (dari CDN), dan kurs TWD/IDR (dari API publik). Tidak ada data formulir yang dikirim keluar browser.

> Hasil prediksi adalah estimasi statistik model, bukan kepastian bahwa nasabah akan gagal bayar.

---

## Arsitektur

```
Browser
  ├─ form 23 fitur (Rupiah)
  ├─ kurs TWD/IDR  ──► open.er-api.com (validasi + cache)
  ├─ konversi Rupiah → TWD (2 desimal, sekali per prediksi)
  ├─ preprocessor.onnx  23 → 29 fitur  (One-Hot + StandardScaler)
  └─ model.onnx         29 → P(Class 1)  (threshold 0,50)
       └─ riwayat di localStorage (tidak dikirim ke mana pun)
```

| Bagian | Teknologi |
|---|---|
| UI | HTML, CSS, JavaScript (ES modules) — tanpa framework |
| Inferensi | `onnxruntime-web` (backend WASM, CDN, versi dipin) |
| Hosting | GitHub Pages (folder `frontend/`) |
| Riwayat | `localStorage` per browser |
| Kurs | `https://open.er-api.com/v6/latest/TWD` |

## Kontrak preprocessing (wajib)

Model dan preprocessor berasal dari penelitian dan **tidak dilatih ulang** oleh aplikasi.

| Tahap | Detail |
|---|---|
| Input | 23 fitur UCI, urutan tetap, tanpa kolom target `default` |
| Mapping | `EDUCATION` 0/5/6 → 4; `MARRIAGE` 0 → 3 (sebelum encoding) |
| One-Hot | `SEX` (2) + `EDUCATION` (4) + `MARRIAGE` (3) = 9 kolom |
| StandardScaler | `LIMIT_BAL`, `AGE`, `BILL_AMT1–6`, `PAY_AMT1–6` = 14 kolom |
| Tanpa skala | `PAY_0`, `PAY_2…PAY_6` = 6 kolom, nilai negatif dipertahankan |
| Output | **29 fitur** → model BPNN → P(Class 0), P(Class 1) |
| Threshold | `0.5` |

Nominal dikirim dalam **Rupiah**, dikonversi satu kali ke **TWD** memakai satu kurs per prediksi. Kurs ditolak bila tidak tersedia atau lebih tua dari 48 jam; tidak ada fallback statis.

## Model penelitian

| Item | Nilai |
|---|---|
| Berkas model | `model_E23_A5_lr0.0001_bs32.keras` (Anggota 4, eksperimen E23) |
| Preprocessor | `preprocessor.joblib` (scikit-learn 1.6.1) |
| Arsitektur | 29 → 16 (ReLU) → 8 (ReLU) → 1 (Sigmoid) |
| Pelatihan | Adam, learning rate 1e-4, batch 32, class weight, maksimum 200 epoch |
| Metrik laporan (split uji 4.500 baris) | accuracy 76,62%, F1 kelas 1 0,5304, ROC-AUC 0,7716 |
| Verifikasi ONNX pada split uji yang sama | accuracy 76,49%; selisih preprocessing ≤ 1e-6 dan probabilitas ≤ 1e-7 dari artifact asli |

Bobot, arsitektur, dan ambang `0.5` tidak diubah saat ekspor; hanya formatnya yang dikonversi ke ONNX.

## Struktur repositori

```
frontend/                    situs statis (yang di-deploy)
  index.html
  assets/
    css/styles.css
    js/
      app.js                 UI + alur prediksi
      contract.js            kontrak 23 fitur, mapping, validasi
      fx.js                  kurs + konversi Rupiah → TWD
      preprocess.js          susun input 23 fitur, baca probabilitas
      inference.js           sesi ONNX + self-test artifact
      history.js             riwayat localStorage
      config.js              path artifact, CDN, sumber kurs
    model/                   hasil ekspor (model.onnx, preprocessor.onnx, meta.json)
scripts/export_onnx.py       konversi artifact penelitian → ONNX
tests/                       unit test Node (kontrak, kurs, riwayat, preprocessing)
requirements-export.txt      dependensi Python untuk ekspor (Python 3.11)
.github/workflows/           deploy GitHub Pages otomatis
```

## Menyiapkan artifact

Situs membutuhkan tiga berkas di `frontend/assets/model/`:

| Berkas | Isi |
|---|---|
| `preprocessor.onnx` | hasil konversi `preprocessor.joblib` (23 → 29) |
| `model.onnx` | hasil konversi model `.keras` (29 → probabilitas) |
| `meta.json` | kontrak, hash SHA-256, dan sampel validasi |

Konversi sekali saja, pada **Python 3.11** dengan versi dependensi di `requirements-export.txt` (TensorFlow 2.22 + Keras 3, scikit-learn 1.6.1):

```bash
py -3.11 -m venv .venv-export
.venv-export\Scripts\activate          # Windows
# source .venv-export/bin/activate     # macOS/Linux
pip install -r requirements-export.txt

python scripts/export_onnx.py ^
  --model path\to\model_E23_A5_lr0.0001_bs32.keras ^
  --preprocessor path\to\preprocessor.joblib
```

Script akan:

1. memeriksa urutan 23 fitur pada preprocessor,
2. mengonversi preprocessor dan model ke ONNX (opset 17),
3. membandingkan keluaran ONNX dengan artifact asli (gagal bila selisih > `1e-5`),
4. menulis `model.onnx`, `preprocessor.onnx`, dan `meta.json`.

Artifact sumber (`.keras`, `.joblib`) **tidak** di-commit. Artifact ONNX hasil ekspor **di-commit** karena memang harus dapat diunduh browser — bobot model di situs ini bersifat publik.

## Menjalankan lokal

Modul ES dan `fetch` memerlukan HTTP, bukan `file://`:

```bash
npx http-server frontend -p 5500 -c-1
# buka http://127.0.0.1:5500
```

Atau `python -m http.server 5500 --directory frontend`. Setelah halaman dimuat, indikator status harus berubah menjadi **“Model siap”**. Jika masih “Model gagal dimuat”, artifact belum diekspor.

## Test

```bash
npm test
```

Menguji kontrak 23/29 fitur, mapping kategori, konversi & validasi kurs, pembacaan probabilitas, dan riwayat.

## Deploy

Panduan langkah demi langkah: **[DEPLOY.md](DEPLOY.md)**.

Ringkasnya: push ke `main` → GitHub **Settings → Pages → Source: GitHub Actions**. Workflow `.github/workflows/deploy-pages.yml` mengunggah folder `frontend/`.

## Troubleshooting

| Gejala | Penyebab / solusi |
|---|---|
| “Model ONNX tidak dapat dimuat” | `frontend/assets/model/` belum berisi artifact; jalankan `scripts/export_onnx.py` lalu commit |
| “Preprocessor menghasilkan N fitur…” | Artifact lama (33 fitur). Ekspor ulang dari preprocessor 29 fitur |
| “Self-test model gagal” | `model.onnx` dan `preprocessor.onnx` tidak berasal dari pasangan artifact yang sama |
| “Integritas … tidak cocok” | `meta.json` dan `.onnx` tidak sinkron / cache lama. Ekspor ulang, redeploy, hard refresh |
| “Runtime ONNX tidak dapat dimuat dari CDN” | CDN diblokir/offline. Self-host `onnxruntime-web`: unduh `dist/ort.min.mjs` + file `.wasm` ke repo dan ubah `ORT_BASE` di `config.js` |
| “Kurs … tidak tersedia / kedaluwarsa” | Provider kurs gagal atau data > 48 jam. Tidak ada fallback; coba lagi nanti |
| Riwayat hilang | `localStorage` dibersihkan atau mode privat; riwayat memang per browser |
| Halaman kosong | Modul ES diblokir saat dibuka via `file://`; gunakan HTTP server |

## Keamanan & privasi

- Tidak ada kredensial, API key, atau backend.
- Data nasabah tidak dikirim ke server mana pun; perhitungan di browser dan riwayat di `localStorage`.
- `onnxruntime-web` dimuat dari CDN jsDelivr dengan versi dipin; integritas artifact ONNX diverifikasi dengan SHA-256.
- Konsekuensi desain statis: siapa pun dapat mengunduh dan memeriksa model. Jangan gunakan pendekatan ini bila bobot model harus rahasia.
