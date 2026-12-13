# Setup Production — KreditGuard

Panduan ringkas deploy ke **Supabase + Abasthan + GitHub Pages**. Detail arsitektur ada di [`README.md`](README.md).

> Kontrak wajib: **23 fitur input → 29 fitur hasil preprocessing**. Artifact lama yang menghasilkan 33 fitur **ditolak** saat startup.

---

## 0. Prasyarat artifact

Siapkan dua file dari penelitian **terbaru**:

| File | Isi |
|---|---|
| `best_model.keras` | Model BPNN dengan input **29 fitur** |
| `preprocessor.joblib` | Mapping kategori → One-Hot Encoding (SEX, EDUCATION, MARRIAGE) → StandardScaler (14 numerik); output **29 fitur** |

Jangan commit kedua file. Jangan membuat ulang scaler/encoder.

Cek sebelum upload (dari `backend/`, Python 3.11):

```bash
python scripts/inspect_artifacts.py --model ../best_model.keras --preprocessor ../preprocessor.joblib
# Harus: "Target 29 fitur: True" dan model input (None, 29)
```

---

## 1. Supabase

1. Buat proyek baru → **SQL Editor** → jalankan [`supabase/schema.sql`](supabase/schema.sql).
2. **Storage → New bucket**: nama `model-bpnn`, **Public = OFF**.
3. Upload `best_model.keras` dan `preprocessor.joblib` ke root bucket:
   - `model-bpnn/best_model.keras`
   - `model-bpnn/preprocessor.joblib`
4. Ambil kredensial lewat tombol **Connect** atau **Settings → API Keys** (halaman lama "Settings → API" sudah dihapus Supabase):
   - **Project URL** → `SUPABASE_URL`
     (ada di dialog **Connect**, atau **Settings → Data API / General**)
   - **Settings → API Keys → tab "Publishable and secret API keys" → Secret key** (`sb_secret_...`) → `SUPABASE_SERVICE_ROLE_KEY`
   - Alternatif (proyek lama): tab **"Legacy API Keys" → `service_role`** (JWT `eyJ...`) → `SUPABASE_SERVICE_ROLE_KEY`
   - Jangan pakai publishable/anon key di backend.

RLS aktif tanpa policy publik: kunci publishable/anon tidak bisa membaca/menulis tabel. Backend memakai secret/service_role yang melewati RLS (BYPASSRLS).

---

## 2. Backend — Abasthan

> Panduan klik-per-klik lengkap: [`ABASTHAN.md`](ABASTHAN.md).

- **Runtime**: Python **3.11**
- **Root directory**: `backend`
- **Build command**:
  ```bash
  pip install -r requirements.txt
  ```
- **Start command**:
  ```bash
  uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1
  ```

### Environment (wajib)

```env
SUPABASE_URL=https://PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...service_role...
SUPABASE_STORAGE_BUCKET=model-bpnn
MODEL_OBJECT=best_model.keras
PREPROCESSOR_OBJECT=preprocessor.joblib
CORS_ORIGINS=https://USERNAME.github.io
TF_NUM_THREADS=1
```

### Environment (opsional)

| Variabel | Default | Fungsi |
|---|---|---|
| `MODEL_SHA256` / `PREPROCESSOR_SHA256` | kosong | Verifikasi integritas artifact |
| `MODEL_VERSION` | `bpnn-credit-default-v1` | Label versi di riwayat |
| `MODEL_CACHE_DIR` | temp sistem | Lokasi cache artifact |
| `EXCHANGE_RATE_API_URL` | `https://open.er-api.com/v6/latest/TWD` | Sumber kurs |
| `FX_CACHE_TTL_SECONDS` | `3600` | TTL cache kurs |
| `FX_MAX_AGE_HOURS` | `48` | Batas umur kurs |
| `FX_TIMEOUT_SECONDS` | `10` | Timeout provider |
| `LOG_LEVEL` | `INFO` | Log |

> Free tier Abasthan (512 MB / 0.1 vCPU): **wajib 1 worker**, `TF_NUM_THREADS=1`, paket `tensorflow-cpu`. Jangan menambah worker/paket ML lain.

---

## 3. Frontend — GitHub Pages

1. Edit [`frontend/assets/js/config.js`](frontend/assets/js/config.js):
   ```js
   API_BASE_URL: "https://APP-ANDA.abasthan.app"
   ```
2. Push ke branch `main` (tidak ada build step; folder `frontend` di-deploy apa adanya).
3. GitHub → **Settings → Pages → Source: GitHub Actions**. Workflow [`deploy-pages.yml`](.github/workflows/deploy-pages.yml) menangani sisanya.
4. Tambahkan origin Pages ke backend, lalu **redeploy backend**:
   ```env
   CORS_ORIGINS=https://USERNAME.github.io
   ```
   Gunakan origin saja (tanpa path repo). Custom domain ditambahkan juga di sini.

---

## 4. Verifikasi go-live

```bash
curl https://APP-ANDA.abasthan.app/health
curl https://APP-ANDA.abasthan.app/api/exchange-rate
```

Checklist:

- [ ] `/health` → `ready: true`, `model.state: ready`, `transformed_features: 29`, `input_features: 23`
- [ ] `/api/exchange-rate` mengembalikan kurs valid + `updated_at`
- [ ] Satu prediksi dari frontend mengembalikan class + P(0)/P(1)
- [ ] Baris baru muncul di dashboard & riwayat
- [ ] Kategori EDUCATION `0/5/6` dan MARRIAGE `0` diterima API dan dipetakan (bukan error)
- [ ] Tidak ada secret/artifact di repo

---

## 5. Troubleshooting

| Gejala | Penyebab / Solusi |
|---|---|
| Storage HTTP 400/404 | Bucket harus `model-bpnn` + privat; objek di root; pakai `service_role`, bukan `anon` |
| `Hasil preprocessing harus memiliki tepat 29 fitur, ditemukan 33` | Preprocessor lama. Upload artifact baru |
| `Model tidak menerima 29 fitur` | Model lama. Upload model 29-input |
| `feature_names_in_` mismatch | Preprocessor beda/urutan 23 kolom berubah. Pakai artifact asli |
| `best_model.keras tidak dapat dimuat` | Python harus 3.11; file `.keras` valid (zip Keras), bukan HDF5 di-rename |
| CORS error | `CORS_ORIGINS` harus origin persis (`https://user.github.io`), lalu redeploy |
| Prediksi 503 kurs | Provider gagal/kedaluwarsa. Tidak ada fallback kurs statis; perbaiki akses outbound |
| OOM / restart | Pastikan 1 worker, `TF_NUM_THREADS=1`, tanpa paket ML tambahan |

---

## 6. Keamanan

- `SUPABASE_SERVICE_ROLE_KEY` hanya di environment backend; tidak pernah di frontend/repo.
- Bucket model privat; tidak ada public URL.
- `CORS_ORIGINS` dibatasi ke origin frontend.
- Request hanya menerima 23 field; field target `default` ditolak.
- Error internal tidak menampilkan stack trace/kredensial.

Untuk pengembangan lokal, lihat bagian 5–6 di [`README.md`](README.md).
