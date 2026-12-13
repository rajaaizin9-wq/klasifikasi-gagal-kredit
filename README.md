# KreditGuard

Klasifikasi risiko gagal bayar kartu kredit dengan model **Backpropagation Neural Network (BPNN)** yang berjalan **sepenuhnya di browser** melalui **ONNX Runtime Web**.

Situs ini statis: tidak ada backend, database, atau server aplikasi. Permintaan jaringan hanya untuk artifact model (dari GitHub Pages), runtime ONNX (dari CDN), dan kurs TWD/IDR (dari API publik). Tidak ada data formulir yang dikirim keluar browser.

> Hasil klasifikasi adalah estimasi statistik model, bukan kepastian bahwa nasabah akan gagal bayar.

---

## Arsitektur

```
Browser
  ├─ form 23 fitur (Rupiah)
  ├─ kurs TWD/IDR  ──► open.er-api.com (validasi + cache)
  ├─ konversi Rupiah → TWD (2 desimal, sekali per klasifikasi)
  ├─ preprocessor.onnx  23 → 29 fitur  (One-Hot + StandardScaler)
  └─ pemilih model → model_e9 / model_e22 / model_e23.onnx
       29 → P(Class 1)  (threshold 0,50)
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

Nominal dikirim dalam **Rupiah**, dikonversi satu kali ke **TWD** memakai satu kurs per klasifikasi. Kurs ditolak bila tidak tersedia atau lebih tua dari 48 jam; tidak ada fallback statis.

## Model penelitian

Tiga model BPNN kandidat dari penelitian dipasang berdampingan dan dapat dipilih di UI (pilihan disimpan di `localStorage`). Semua memakai preprocessor yang sama; tidak ada model yang dilatih ulang oleh aplikasi.

| ID | Berkas sumber | Arsitektur | Accuracy | F1 kelas 1 | ROC-AUC |
|---|---|---|---|---|---|
| `e9` (default) | `model_E9_A6_lr0.01_bs16` | 29 → 32 → 16 → 1 | **77,00%** | **0,5430** | **0,7722** |
| `e22` | `model_E22_A5_lr0.0001_bs16` | 29 → 16 → 8 → 1 | 76,58% | 0,5307 | 0,7688 |
| `e23` | `model_E23_A5_lr0.0001_bs32` | 29 → 16 → 8 → 1 | 76,49% | 0,5289 | 0,7692 |

- Metrik dihitung pada split uji penelitian yang sama (`X_test.npy`, 4.500 baris, 996 positif) dengan ambang `0.5`.
- Model default dipilih otomatis oleh skrip ekspor berdasarkan F1 tertinggi (`e9`).
- Grafik loss tiap model ditampilkan dari artifact penelitian (`loss/*.png`) melalui tombol **Lihat grafik loss**.
- Verifikasi ONNX: selisih preprocessing ≤ 1e-6 dan probabilitas ≤ 1e-7 dibanding artifact asli; self-test di browser menggunakan sampel validasi yang sama.

Bobot, arsitektur, dan ambang `0.5` tidak diubah saat ekspor; hanya formatnya yang dikonversi ke ONNX.

## Struktur repositori

```
frontend/                    situs statis (yang di-deploy)
  index.html
  assets/
    css/styles.css
    css/minimal.css        tema minimal (dimuat setelah styles.css)
    js/
      app.js                 UI + alur klasifikasi
      contract.js            kontrak 23 fitur, mapping, validasi
      fx.js                  kurs + konversi Rupiah → TWD
      preprocess.js          susun input 23 fitur, baca probabilitas
      inference.js           sesi ONNX + self-test artifact
      history.js             riwayat localStorage
      config.js              path artifact, CDN, sumber kurs
    model/                   hasil ekspor
      preprocessor.onnx      One-Hot + StandardScaler (23 → 29)
      model_e9.onnx          model kandidat E9 (default)
      model_e22.onnx         model kandidat E22
      model_e23.onnx         model kandidat E23
      loss/*.png             grafik loss tiap model
      meta.json              kontrak, hash, metrik, sampel validasi
scripts/export_onnx.py       konversi artifact penelitian → ONNX
tests/                       unit test Node (kontrak, kurs, riwayat, preprocessing)
requirements-export.txt      dependensi Python untuk ekspor (Python 3.11)
.github/workflows/           deploy GitHub Pages otomatis
```

## Menyiapkan artifact

Situs membutuhkan artifact berikut di `frontend/assets/model/`:

| Berkas | Isi |
|---|---|
| `preprocessor.onnx` | hasil konversi `preprocessor.joblib` (23 → 29) |
| `model_<id>.onnx` | satu berkas per model `.keras` (29 → probabilitas) |
| `loss/<nama>.png` | grafik loss tiap model (opsional, ditampilkan di UI) |
| `meta.json` | kontrak, hash SHA-256, metrik uji, dan sampel validasi |

Konversi sekali saja, pada **Python 3.11** dengan versi dependensi di `requirements-export.txt` (TensorFlow 2.22 + Keras 3, scikit-learn 1.6.1):

```bash
py -3.11 -m venv .venv-export
.venv-export\Scripts\activate          # Windows
# source .venv-export/bin/activate     # macOS/Linux
pip install -r requirements-export.txt

python scripts/export_onnx.py ^
  --preprocessor path\to\preprocessor.joblib ^
  --model e9=path\to\model_E9_A6_lr0.01_bs16.keras ^
  --model e22=path\to\model_E22_A5_lr0.0001_bs16.keras ^
  --model e23=path\to\model_E23_A5_lr0.0001_bs32.keras ^
  --loss e9=path\to\loss_E9_A6_lr0.01_bs16.png ^
  --loss e22=path\to\loss_E22_A5_lr0.0001_bs16.png ^
  --loss e23=path\to\loss_E23_A5_lr0.0001_bs32.png ^
  --test-x path\to\X_test.npy ^
  --test-y path\to\y_test.npy
```

Script akan:

1. memeriksa urutan 23 fitur pada preprocessor,
2. mengonversi preprocessor dan setiap model ke ONNX (opset 17),
3. membandingkan keluaran ONNX dengan artifact asli (gagal bila selisih > `1e-5`),
4. menghitung metrik uji tiap model (bila `--test-x`/`--test-y` diberikan),
5. menulis `model_<id>.onnx`, `preprocessor.onnx`, `loss/*.png`, dan `meta.json`.

Model default di `meta.json` adalah model dengan F1 kelas 1 tertinggi. Artifact sumber (`.keras`, `.joblib`) **tidak** di-commit. Artifact ONNX hasil ekspor **di-commit** karena memang harus dapat diunduh browser — bobot model di situs ini bersifat publik.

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
| “Self-test model gagal” | `model_<id>.onnx` dan `preprocessor.onnx` tidak berasal dari pasangan artifact yang sama, atau `meta.json` tidak diperbarui |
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
