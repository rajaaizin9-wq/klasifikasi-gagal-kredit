# KreditGuard

Aplikasi web prediksi risiko gagal bayar kartu kredit menggunakan model **Backpropagation Neural Network (BPNN)** dan dataset **UCI Default of Credit Card Clients**.

- Frontend statis: HTML, CSS, JavaScript murni, siap untuk GitHub Pages.
- Backend: FastAPI + Uvicorn di Abasthan.
- Model dan preprocessor: diambil dari **Supabase Storage privat**.
- Database: Supabase PostgreSQL dengan RLS.
- Nominal input: **Rupiah**, dikonversi satu kali ke **TWD** di backend memakai kurs API yang tervalidasi.

> Hasil prediksi model adalah estimasi statistik, bukan kepastian bahwa nasabah akan gagal bayar.

---

## 1. Arsitektur

```text
┌─────────────────────────────┐
│ GitHub Pages                │
│ HTML + CSS + JS (tanpa build)│
│ Form 23 fitur dalam Rupiah  │
└──────────────┬──────────────┘
               │ HTTPS / JSON
               ▼
┌─────────────────────────────┐
│ Abasthan — FastAPI          │
│ 1 worker, RAM dioptimalkan  │
│ • validasi input            │
│ • kurs TWD/IDR              │
│ • konversi Rupiah → TWD     │
│ • preprocessor.joblib       │
│ • best_model.keras          │
└───────┬─────────────┬───────┘
        │             │
        ▼             ▼
┌──────────────┐  ┌────────────────────────┐
│ Supabase     │  │ Supabase Storage privat│
│ PostgreSQL   │  │ model-bpnn/            │
│ RLS aktif    │  │  best_model.keras      │
│ service role │  │  preprocessor.joblib   │
└──────────────┘  └────────────────────────┘
        │
        ▼
  API kurs publik TWD/IDR
```

Frontend **tidak pernah** memegang service role key, tidak memanggil Supabase langsung, dan tidak melakukan konversi Rupiah. Semua akses database/storage melalui backend.

---

## 2. Struktur repositori

```text
.
├── frontend/
│   ├── index.html
│   └── assets/
│       ├── css/styles.css
│       ├── js/config.js          ← ubah API_BASE_URL sebelum deploy
│       ├── js/app.js
│       └── favicon.svg
├── backend/
│   ├── app/
│   │   ├── main.py               ← endpoint FastAPI
│   │   ├── config.py
│   │   ├── features.py           ← kontrak urutan 23 fitur
│   │   ├── currency.py           ← satu-satunya konversi IDR → TWD
│   │   ├── schemas.py
│   │   └── services/
│   │       ├── storage.py        ← unduh artifact dari Supabase
│   │       ├── model_manager.py  ← load sekali, inferensi di memori
│   │       ├── exchange_rate.py  ← kurs + validasi kedaluwarsa
│   │       └── predictions.py    ← PostgREST + service role
│   ├── scripts/inspect_artifacts.py
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   ├── .env.example
│   └── pytest.ini
├── supabase/schema.sql
└── .github/workflows/deploy-pages.yml
```

File `best_model.keras` dan `preprocessor.joblib` **tidak disertakan** dan tidak boleh di-commit. Keduanya diunggah ke bucket privat Supabase Storage.

---

## 3. Kontrak model (wajib)

Aplikasi tidak melatih ulang model dan tidak membuat scaler/encoder baru. Seluruh transformasi memakai `preprocessor.joblib` **terbaru**; model/preprocessor lama yang masih menghasilkan 33 fitur tidak boleh dipakai.

Pipeline preprocessing (urutan wajib):

1. **Pemetaan kategori** (dilakukan sebelum encoding):
   - `EDUCATION`: `0, 5, 6 → 4` (Others)
   - `MARRIAGE`: `0 → 3` (Others)
2. **One-Hot Encoding** untuk `SEX`, `EDUCATION`, `MARRIAGE`:
   - `SEX` → 2 kolom
   - `EDUCATION` → 4 kolom (1–4)
   - `MARRIAGE` → 3 kolom (1–3)
3. **StandardScaler** untuk `LIMIT_BAL`, `AGE`, `BILL_AMT1..6`, `PAY_AMT1..6` (14 kolom).
4. `PAY_0, PAY_2..PAY_6` tetap numerik asli (6 kolom), termasuk kode negatif `-2`/`-1`.

Total hasil transformasi: **2 + 4 + 3 + 14 + 6 = 29 fitur**.

- 23 fitur input, urutan persis:
  `LIMIT_BAL, SEX, EDUCATION, MARRIAGE, AGE, PAY_0, PAY_2, PAY_3, PAY_4, PAY_5, PAY_6, BILL_AMT1..6, PAY_AMT1..6`
- `default` tidak pernah dikirim ke model.
- `preprocessor.transform()` harus menghasilkan **tepat 29 fitur**.
- Model BPNN terbaru menerima 29 fitur dan mengeluarkan probabilitas Class 1.
- Threshold klasifikasi: **0,50**.
- Nilai negatif `PAY_0` dan `PAY_2..PAY_6` dipertahankan.
- Mapping kategori diterapkan backend sebelum `preprocessor.transform()`. Frontend hanya menampilkan kategori final (Education 1–4, Marriage 1–3), tetapi backend tetap memetakan `0/5/6 → 4` dan `0 → 3` untuk request API langsung.
- Nominal dikirim dalam TWD setelah konversi, bukan dinormalisasi ulang di frontend. StandardScaler **tidak pernah** di-fit ulang dengan data pengguna.
- Backend memvalidasi `preprocessor.feature_names_in_` (23 kolom) jika tersedia dan memeriksa hasil transformasi **29 kolom** saat startup.

Untuk memeriksa file penelitian sebelum deploy:

```bash
cd backend
python scripts/inspect_artifacts.py \
  --model ../best_model.keras \
  --preprocessor ../preprocessor.joblib
```

Script hanya melakukan inspeksi. Tidak mengubah, melatih ulang, atau menyimpan model.

---

## 4. Setup Supabase

### 4.1 Buat proyek dan tabel

1. Buat proyek Supabase baru.
2. Buka **SQL Editor**.
3. Jalankan isi [`supabase/schema.sql`](supabase/schema.sql).

Schema membuat `public.credit_risk_predictions`, index, constraint, dan RLS. RLS aktif **tanpa policy untuk `anon`/`authenticated`**, sehingga browser tidak bisa membaca riwayat. Backend memakai `service_role` yang melewati RLS.

### 4.2 Buat bucket privat dan unggah artifact

1. Buka **Storage → New bucket**.
2. Nama bucket: `model-bpnn`.
3. Pastikan **Public bucket = OFF**.
4. Unggah:
   - `best_model.keras`
   - `preprocessor.joblib`

Path menjadi:

```text
model-bpnn/best_model.keras
model-bpnn/preprocessor.joblib
```

Tidak perlu membuat policy storage. Backend mengunduh dengan service role key.

Jika ingin memakai bucket lain, misalnya bucket `models` dengan prefix `model-bpnn/`, atur:

```env
SUPABASE_STORAGE_BUCKET=models
MODEL_OBJECT=model-bpnn/best_model.keras
PREPROCESSOR_OBJECT=model-bpnn/preprocessor.joblib
```

### 4.3 Ambil kredensial backend

Dari **Project Settings → API**:

- Project URL → `SUPABASE_URL`
- `service_role` secret → `SUPABASE_SERVICE_ROLE_KEY`

Jangan memakai `anon` key untuk backend dan jangan pernah menaruh `service_role` di frontend.

---

## 5. Menjalankan backend secara lokal

Prasyarat: **Python 3.11** (TensorFlow CPU 2.15 belum mendukung Python 3.12/3.13).

```bash
cd backend
python -m venv .venv

# Windows
.venv\Scripts\activate

# Linux/macOS
# source .venv/bin/activate

pip install -r requirements.txt
copy .env.example .env        # Windows
# cp .env.example .env       # Linux/macOS
```

Edit `backend/.env`, minimal:

```env
SUPABASE_URL=https://PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...
SUPABASE_STORAGE_BUCKET=model-bpnn
CORS_ORIGINS=http://localhost:5500,http://127.0.0.1:5500
```

Jalankan **satu worker**:

```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1
```

Cek:

- `http://127.0.0.1:8000/health`
- `http://127.0.0.1:8000/docs`

Saat pertama kali dijalankan, backend mengunduh kedua artifact ke direktori temp, memvalidasi, lalu memuatnya ke memori. Endpoint prediksi **tidak** mengunduh ulang atau mengimpor TensorFlow setiap request.

Status `/health`:

- `starting` / `downloading` / `loading`: model masih disiapkan.
- `ok` + `ready: true`: model siap.
- `degraded`: terjadi error; detail aman tersedia di `model.error`.

### Variabel environment penting

| Variabel | Default | Keterangan |
|---|---|---|
| `SUPABASE_URL` | — | URL proyek Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | — | Hanya backend |
| `SUPABASE_STORAGE_BUCKET` | `model-bpnn` | Bucket privat |
| `MODEL_OBJECT` | `best_model.keras` | Objek model |
| `PREPROCESSOR_OBJECT` | `preprocessor.joblib` | Objek preprocessor |
| `MODEL_SHA256` | kosong | Opsional, verifikasi integritas |
| `PREPROCESSOR_SHA256` | kosong | Opsional, verifikasi integritas |
| `MODEL_CACHE_DIR` | temp sistem | Cache sementara artifact |
| `EXCHANGE_RATE_API_URL` | `open.er-api.com` | Penyedia kurs TWD |
| `FX_CACHE_TTL_SECONDS` | `3600` | Cache kurs di memori |
| `FX_MAX_AGE_HOURS` | `48` | Batas umur data kurs |
| `CORS_ORIGINS` | localhost | Origin frontend, pisahkan koma |
| `TF_NUM_THREADS` | `1` | Optimasi RAM/CPU |

---

## 6. Menjalankan frontend lokal

```bash
cd frontend
python -m http.server 5500
```

Buka `http://localhost:5500`.

`frontend/assets/js/config.js` otomatis memakai `http://127.0.0.1:8000` saat dijalankan di localhost. Untuk produksi, ubah:

```js
API_BASE_URL: "https://kreditguard-api.abasthan.app"
```

Jangan tambahkan kredensial apa pun ke file ini.

---

## 7. Deploy backend ke Abasthan

1. Push repositori ke GitHub/GitLab.
2. Buat **Web Service** Python di Abasthan.
3. Pilih **Python 3.11**.
4. **Root directory**: `backend`.
5. **Build command**:
   ```bash
   pip install -r requirements.txt
   ```
6. **Start command**:
   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1
   ```
7. Tambahkan semua environment variable dari `.env` melalui panel Abasthan.
8. Deploy dan cek `https://APP-ANDA.abasthan.app/health`.

Catatan free plan Abasthan: **512 MB RAM, 0.1 vCPU**. Karena itu:

- Gunakan **satu worker saja**. Setiap worker akan memuat TensorFlow dan model sendiri.
- `tensorflow-cpu` dipakai, bukan paket GPU.
- Thread TensorFlow dibatasi satu.
- Model/preprocessor dimuat sekali dan disimpan di memori.
- Cold start setelah instance tidur akan memerlukan waktu saat model dimuat kembali.

Jika health menunjukkan error memuat runtime karena RAM, opsi pertama adalah memastikan tidak ada worker ganda dan tidak ada proses lain di instance. TensorFlow memang runtime berat; model 22 KB bukan berarti proses TensorFlow hanya 22 KB.

---

## 8. Deploy frontend ke GitHub Pages

1. Edit `frontend/assets/js/config.js`, isi URL Abasthan.
2. Commit dan push ke branch `main`.
3. Di repository GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) akan mengunggah folder `frontend`.
5. Tambahkan origin GitHub Pages ke `CORS_ORIGINS` backend:
   ```env
   CORS_ORIGINS=https://USERNAME.github.io
   ```
   Gunakan origin saja, tanpa path repository. Jika memakai custom domain, tambahkan juga origin tersebut.
6. Redeploy backend setelah mengubah environment.

Workflow mengasumsikan branch utama bernama `main`. Sesuaikan jika branch Anda `master`.

---

## 9. API

| Method | Endpoint | Keterangan |
|---|---|---|
| `GET` | `/health` | Status API + kesiapan model |
| `GET` | `/api/exchange-rate` | Kurs TWD/IDR valid + waktu update |
| `POST` | `/api/predict` | Prediksi dari 23 fitur Rupiah |
| `GET` | `/api/dashboard` | Statistik total/Class 0/Class 1 + 8 riwayat terbaru |
| `GET` | `/api/predictions?limit=15&offset=0` | Riwayat berpaginasi |

Payload prediksi memakai nama fitur uppercase persis. Contoh lengkap tersedia di Swagger `/docs`. Ringkasnya:

```json
{
  "LIMIT_BAL": 5000000,
  "SEX": 1,
  "EDUCATION": 2,
  "MARRIAGE": 2,
  "AGE": 35,
  "PAY_0": 0,
  "PAY_2": -1,
  "PAY_3": 0,
  "PAY_4": 0,
  "PAY_5": 0,
  "PAY_6": 0,
  "BILL_AMT1": 1000000,
  "BILL_AMT2": 950000,
  "BILL_AMT3": 900000,
  "BILL_AMT4": 850000,
  "BILL_AMT5": 800000,
  "BILL_AMT6": 750000,
  "PAY_AMT1": 300000,
  "PAY_AMT2": 300000,
  "PAY_AMT3": 300000,
  "PAY_AMT4": 300000,
  "PAY_AMT5": 300000,
  "PAY_AMT6": 300000
}
```

Field `default` akan ditolak karena model request melarang field tambahan.

---

## 10. Alur kurs dan konversi

1. Frontend mengirim nominal **Rupiah**.
2. Backend meminta kurs TWD→IDR ke API publik, lalu menyimpannya di cache memori.
3. Kurs divalidasi: harus positif, waktu update tidak di masa depan, dan umurnya tidak melewati `FX_MAX_AGE_HOURS`.
4. Backend mengonversi **semua** nominal dengan satu snapshot kurs:
   `TWD = IDR ÷ (IDR per 1 TWD)`.
5. Nilai TWD, kurs, waktu update, dan waktu pengambilan disimpan di riwayat.
6. Jika kurs gagal diperbarui setelah cache kedaluwarsa atau kurs sudah terlalu tua, prediksi **ditolak** dan tidak memakai fallback hard-coded.

Frontend hanya menampilkan kurs yang dikembalikan backend dan tidak pernah mengonversi nominal.

---

## 11. Database

Tabel `public.credit_risk_predictions` menyimpan:

- ID UUID dan waktu prediksi.
- Seluruh 23 fitur asli, nominal dalam Rupiah.
- Snapshot JSON Rupiah dan nominal hasil konversi TWD.
- Kurs yang dipakai, waktu update penyedia, waktu pengambilan.
- Kelas prediksi, probabilitas Class 0/Class 1, threshold, versi model.

RLS diaktifkan. Tidak ada policy publik; `anon` dan `authenticated` tidak memiliki akses tabel. Backend memakai `service_role` untuk insert/select dan tetap tidak mengekspos key ke browser. Dashboard membaca data melalui endpoint backend, bukan langsung ke Supabase.

---

## 12. Keamanan dan privasi

- Service role key hanya di environment backend.
- Bucket model privat; tidak ada public URL.
- CORS dibatasi ke origin frontend.
- Endpoint menerima hanya 23 field yang dikenal; field target `default` ditolak.
- Model dan preprocessor divalidasi sebelum siap melayani request.
- Error internal tidak mengembalikan stack trace atau kredensial.
- Data nasabah tetap merupakan data sensitif. Gunakan koneksi HTTPS, batasi akses dashboard, dan pertimbangkan kebijakan retensi data sesuai kebutuhan.

Supabase Auth tidak wajib dan tidak diaktifkan dalam implementasi ini. Jika dashboard perlu dibatasi per pengguna, tambahkan autentikasi di backend sebelum membuka endpoint riwayat.

---

## 13. Pengujian

```bash
cd backend
pip install -r requirements-dev.txt
pytest
```

Tes bawaan memeriksa kontrak 23 fitur, konversi sekali, nominal negatif, dan penolakan field target.

Pemeriksaan manual setelah deploy:

```bash
curl https://APP-ANDA.abasthan.app/health
curl https://APP-ANDA.abasthan.app/api/exchange-rate
```

Lalu lakukan satu prediksi dari frontend dan pastikan baris baru muncul di dashboard/riwayat.

---

## 14. Troubleshooting

**`/health` state `error`, pesan Supabase Storage HTTP 400/404**
- Pastikan bucket benar-benar bernama `model-bpnn` dan privat.
- Pastikan objek berada di root bucket, atau sesuaikan `MODEL_OBJECT` / `PREPROCESSOR_OBJECT`.
- Pastikan memakai `service_role`, bukan `anon`.
- Cek path lengkap: `model-bpnn/best_model.keras`.

**`preprocessor.joblib` gagal dimuat / feature order mismatch**
- Samakan versi scikit-learn dengan lingkungan training bila memungkinkan.
- Jalankan `scripts/inspect_artifacts.py` untuk melihat `feature_names_in_`.
- Aplikasi sengaja menolak preprocessor yang urutan fiturnya berbeda.

**Hasil transformasi bukan 29 fitur**
- Artifact yang diunggah bukan dari penelitian terbaru, atau pipeline berbeda.
- Pastikan model/preprocessor lama (33 fitur) tidak dipakai.
- Jangan membuat scaler/encoder baru; gunakan artifact asli.

**Model tidak dapat dimuat TensorFlow**
- Gunakan Python 3.11 dan `tensorflow-cpu==2.15.1`.
- Pastikan file `.keras` valid (zip Keras), bukan file HDF5 lama yang hanya diganti ekstensi.

**CORS error di browser**
- `CORS_ORIGINS` harus berisi origin persis, misalnya `https://username.github.io`.
- Jangan sertakan path repository.
- Redeploy backend setelah mengubah env.

**Kurs tidak tersedia / prediksi 503**
- Cek `EXCHANGE_RATE_API_URL` dan akses outbound instance.
- Kurs tidak akan dipakai jika penyedia gagal atau data kedaluwarsa. Ini disengaja.
- Perbarui dari tombol **Perbarui** di form setelah API pulih.

**RAM habis di free plan**
- Pastikan hanya satu worker.
- Jangan tambahkan paket ML lain.
- Jika tetap OOM, instance 512 MB memang batas keras untuk TensorFlow. Naikkan RAM atau gunakan runtime inferensi yang lebih ringan sambil tetap memakai bobot model asli.

---

## 15. Checklist go-live

- [ ] SQL schema sudah dijalankan.
- [ ] Bucket `model-bpnn` privat berisi kedua artifact.
- [ ] `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` hanya ada di backend.
- [ ] `CORS_ORIGINS` berisi origin GitHub Pages.
- [ ] `API_BASE_URL` di frontend menunjuk ke backend Abasthan.
- [ ] `/health` menunjukkan `ready: true`.
- [ ] Satu prediksi tersimpan dan muncul di dashboard.
- [ ] Riwayat menampilkan Rupiah, TWD, kurs, dan waktu kurs.
- [ ] Tidak ada file model/kredensial di commit.
