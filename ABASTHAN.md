# Tutorial Deploy Backend ke Abasthan

Panduan langkah demi langkah men-deploy **FastAPI KreditGuard** ke Abasthan Free tier (512 MB RAM / 0.1 vCPU). Untuk setup Supabase & frontend, lihat [`PRODUCTION.md`](PRODUCTION.md).

> **Penting:** pilih **Python 3.11**. `tensorflow-cpu==2.15.1` tidak punya wheel untuk 3.12/3.13, jadi build akan gagal di runtime lain.

---

## 0. Prasyarat

- [ ] Repo sudah di GitHub/GitLab/Bitbucket (bukan folder lokal saja).
- [ ] Bucket Supabase `model-bpnn` sudah berisi `best_model.keras` + `preprocessor.joblib` (29 fitur).
- [ ] `supabase/schema.sql` sudah dijalankan.
- [ ] Akun Abasthan (daftar di <https://dashboard.abasthan.com>, tanpa kartu kredit).

---

## 1. Push repo ke GitHub

Dari root proyek:

```bash
git init
git add .
git commit -m "KreditGuard: BPNN 29-fitur"
git branch -M main
git remote add origin https://github.com/USER/REPO.git
git push -u origin main
```

`.gitignore` sudah mengecualikan `.env`, `*.keras`, `*.joblib`, dan cache. **Jangan** commit artifact/kredensial.

---

## 2. Buat Web Service

1. Buka <https://dashboard.abasthan.com>.
2. Klik **+ Create App** (kanan atas) → **App Services → Web Service**.
3. Pilih **GitHub** (atau GitLab/Bitbucket) → otorisasi → pilih repo & **branch `main`**.
   - Alternatif: **Public Git Repository** + URL repo.

---

## 3. Konfigurasi aplikasi

Saat muncul form *Application Configuration*, isi persis:

| Field | Nilai |
|---|---|
| **App Language & Version** | **Python 3.11** |
| **Root Directory** | `backend` |
| **Build Command** | `pip install -r requirements.txt` |
| **Start Command** | `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1` |
| **Instance Type** | **Free** |

Catatan:
- `--workers 1` **wajib**. Setiap worker memuat TensorFlow + model sendiri.
- Jangan pakai `127.0.0.1` atau port hard-code; harus `0.0.0.0:$PORT`.
- Jika ada field **Health Check Path**, isi `/health`.

---

## 4. Environment Variables

Buka bagian **Environment Variables** → **Import .env File** (atau tambah satu per satu):

```env
SUPABASE_URL=https://PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...        # Secret key (atau legacy service_role)
SUPABASE_STORAGE_BUCKET=model-bpnn
MODEL_OBJECT=best_model.keras
PREPROCESSOR_OBJECT=preprocessor.joblib
CORS_ORIGINS=https://USERNAME.github.io
TF_NUM_THREADS=1
ENVIRONMENT=production
LOG_LEVEL=INFO
```

Opsional (integritas/versi):

```env
MODEL_SHA256=
PREPROCESSOR_SHA256=
MODEL_VERSION=bpnn-credit-default-v1
FX_CACHE_TTL_SECONDS=3600
FX_MAX_AGE_HOURS=48
FX_TIMEOUT_SECONDS=10
```

> `SUPABASE_SERVICE_ROLE_KEY` adalah **secret**. Jangan pernah ditaruh di repo/frontend. `CORS_ORIGINS` = origin frontend saja, tanpa path.

---

## 5. Deploy

1. Klik **Deploy Web Service**.
2. Pantau **build logs**. Build `tensorflow-cpu` bisa beberapa menit (dependency di-cache setelahnya).
3. Setelah status **LIVE**, salin URL:
   ```
   https://NAMA-APP.abasthan.app
   ```

Aktifkan **Auto-Deploy** di pengaturan app agar setiap `git push` ke `main` otomatis redeploy.

---

## 6. Verifikasi

```bash
curl https://NAMA-APP.abasthan.app/health
curl https://NAMA-APP.abasthan.app/api/exchange-rate
```

Yang harus terlihat di `/health`:

- `status: ok`, `ready: true`
- `model.input_features: 23`
- `model.transformed_features: 29`
- `model.state: ready`

Model dimuat di background saat startup. Jika baru deploy, `ready` bisa `false` beberapa saat — cek lagi. Halaman `/docs` juga harus terbuka.

Uji satu prediksi:

```bash
curl -X POST https://NAMA-APP.abasthan.app/api/predict \
  -H "Content-Type: application/json" \
  -d '{"LIMIT_BAL":5000000,"SEX":1,"EDUCATION":2,"MARRIAGE":2,"AGE":35,
       "PAY_0":0,"PAY_2":-1,"PAY_3":0,"PAY_4":0,"PAY_5":0,"PAY_6":0,
       "BILL_AMT1":1000000,"BILL_AMT2":950000,"BILL_AMT3":900000,
       "BILL_AMT4":850000,"BILL_AMT5":800000,"BILL_AMT6":750000,
       "PAY_AMT1":300000,"PAY_AMT2":300000,"PAY_AMT3":300000,
       "PAY_AMT4":300000,"PAY_AMT5":300000,"PAY_AMT6":300000}'
```

Respons harus berisi `prediction`, `probability_class_0/1`, dan `model.transformed_features: 29`.

---

## 7. Sambungkan frontend

1. Edit `frontend/assets/js/config.js`:
   ```js
   API_BASE_URL: "https://NAMA-APP.abasthan.app"
   ```
2. Tambahkan origin GitHub Pages ke `CORS_ORIGINS` backend, lalu **redeploy**:
   ```env
   CORS_ORIGINS=https://USERNAME.github.io
   ```
3. Push frontend dan deploy ke GitHub Pages (lihat `PRODUCTION.md` §3).

---

## 8. Update kode / model

- **Kode berubah**: `git push` → auto-deploy (atau klik **Redeploy**).
- **Model/preprocessor baru**: upload ke Supabase (timpa objek). Restart/redeploy app agar cache temp dibuang dan artifact diunduh ulang.
- Jangan menaruh artifact di disk Abasthan — filesystem instance bersifat sementara.

---

## 9. Gotchas khusus KreditGuard

| Masalah | Solusi |
|---|---|
| Build gagal saat `pip install tensorflow-cpu` | Runtime bukan Python 3.11. Ganti ke **3.11** |
| `Application failed to bind` | Start command salah. Harus `0.0.0.0:$PORT` |
| App restart/OOM saat load model | Free tier 512 MB ketat untuk TensorFlow. Pastikan **1 worker**, `TF_NUM_THREADS=1`; jika tetap OOM, naikkan plan ke RAM lebih besar (Standard 2 GB) |
| `/health` lama `ready: false` | Model masih dimuat / cold start. Tunggu, lalu cek lagi |
| Storage 400/404 saat load | Bucket/objek salah atau key bukan secret/service_role |
| `tepat 29 fitur` error | Preprocessor lama (33 fitur). Upload artifact baru |
| CORS error | `CORS_ORIGINS` harus origin persis, lalu redeploy |
| Prediksi 503 | Kurs provider gagal/kedaluwarsa; tidak ada fallback statis |

> Realistis soal RAM: model 20-an KB, tetapi proses TensorFlow bisa memakai ratusan MB. Free tier cukup untuk mencoba, tetapi untuk produksi yang stabil biasanya perlu plan dengan RAM ≥ 2 GB.

---

## 10. Opsional: custom domain

Di pengaturan app → **Custom Domains**, tambahkan domain, arahkan DNS sesuai instruksi, lalu pastikan origin domain itu juga masuk `CORS_ORIGINS` backend.
