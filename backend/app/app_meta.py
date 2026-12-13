"""Public API metadata."""

TITLE = "KreditGuard - Prediksi Risiko Gagal Bayar Kartu Kredit"
DESCRIPTION = """
API prediksi risiko gagal bayar kartu kredit menggunakan model
Backpropagation Neural Network (BPNN).

- 23 fitur input sesuai dataset UCI Default of Credit Card Clients.
- Preprocessing dan model diambil dari Supabase Storage privat.
- nominal input dalam Rupiah, dikonversi sekali ke TWD menggunakan kurs yang
  tervalidasi sebelum preprocessing.
"""
