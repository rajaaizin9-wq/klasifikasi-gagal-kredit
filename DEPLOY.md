# Deploy ke GitHub Pages

Panduan singkat untuk menerbitkan KreditGuard sebagai situs statis. Tidak ada backend, server, atau database yang perlu dikonfigurasi.

---

## 0. Prasyarat

- [ ] `frontend/assets/model/` berisi `model.onnx`, `preprocessor.onnx`, `meta.json` (lihat [README](README.md#menyiapkan-artifact)).
- [ ] `npm test` lulus.
- [ ] Repositori sudah ada di GitHub.

---

## 1. Ekspor artifact (sekali per model)

Pada Python 3.11, dengan versi dependensi yang dipin di `requirements-export.txt`:

```bash
py -3.11 -m venv .venv-export
.venv-export\Scripts\activate
pip install -r requirements-export.txt

python scripts/export_onnx.py ^
  --model path\to\model_E23_A5_lr0.0001_bs32.keras ^
  --preprocessor path\to\preprocessor.joblib
```

Keluaran yang harus muncul:

```
preprocessor max|Δ| = ... , model |ΔP(1)| = ... , P(1) sampel = ...
Selesai:
  frontend/assets/model/preprocessor.onnx  (... byte)
  frontend/assets/model/model.onnx         (... byte)
  frontend/assets/model/meta.json          (... byte)
```

Jika muncul error selisih/selftest, **jangan deploy** — artifact tidak cocok.

---

## 2. Commit & push

```bash
git add frontend/assets/model
git add frontend scripts tests package.json requirements-export.txt README.md DEPLOY.md
git commit -m "KreditGuard: inferensi ONNX statis"
git push
```

Yang **tidak** boleh ikut: `*.keras`, `*.joblib`, `.env`, `node_modules/`. Artifact ONNX **harus** ikut (memang publik).

---

## 3. Aktifkan GitHub Pages

1. Buka repo → **Settings → Pages**.
2. **Source**: **GitHub Actions**.
3. Push ke `main` (atau **Actions → Deploy frontend to GitHub Pages → Run workflow**).
4. Tunggu job `deploy` selesai, lalu buka URL yang muncul:
   ```
   https://USERNAME.github.io/REPO/
   ```

Workflow mengunggah folder `frontend/` apa adanya (tanpa build). `.nojekyll` sudah disertakan.

---

## 4. Verifikasi go-live

Buka situs, lalu:

- [ ] Indikator kanan atas berubah dari **“Memuat model ONNX…”** menjadi **“Model siap”**.
- [ ] Kartu **Model BPNN** menampilkan `29 fitur · threshold 0,50`.
- [ ] Chip kurs menampilkan nilai Rupiah per 1 TWD (bukan “Tidak tersedia”).
- [ ] Tombol **Contoh aman** → prediksi menghasilkan Class 0 atau Class 1 beserta P(Class 0)/P(Class 1).
- [ ] Hasil menampilkan waktu prediksi, kurs yang dipakai, dan ID riwayat.
- [ ] Muat ulang halaman → riwayat tetap ada (localStorage).
- [ ] DevTools → Network: hanya `frontend/assets/model/*`, CDN ONNX, dan `open.er-api.com`. Tidak ada data form yang terkirim.

Uji cepat tanpa UI:

```bash
curl -I https://USERNAME.github.io/REPO/assets/model/model.onnx
# 200 + content-type application/octet-stream
```

---

## 5. Update model / kode

| Perubahan | Langkah |
|---|---|
| Kode UI | `git push` ke `main` → deploy otomatis |
| Model atau preprocessor | Ekspor ulang → commit `frontend/assets/model/*` → push |
| Runtime ONNX | Ubah `ORT_VERSION` + `ORT_BASE` di `frontend/assets/js/config.js` |

Setelah artifact berubah, `meta.json` ikut berubah sehingga hash baru terverifikasi otomatis. GitHub Pages meng-cache berkas ±10 menit; aplikasi memakai `cache: "no-cache"` saat mengunduh artifact, dan hard refresh (`Ctrl+Shift+R`) mempercepat pembaruan di browser.

---

## 6. Custom domain (opsional)

1. **Settings → Pages → Custom domain** → isi domain → **Save**.
2. Buat record DNS sesuai instruksi GitHub (`CNAME` ke `USERNAME.github.io`).
3. Aktifkan **Enforce HTTPS**.

Tidak ada konfigurasi CORS: halaman dan artifact berasal dari origin yang sama.

---

## 7. Checklist keamanan

- [ ] Tidak ada `.env`, API key, atau service role key di repo.
- [ ] Artifact sumber (`*.keras`, `*.joblib`) tidak di-commit.
- [ ] Disklaimer “hasil prediksi model, bukan kepastian” tetap tampil.
- [ ] Bobot model memang boleh publik (konsekuensi situs statis).
