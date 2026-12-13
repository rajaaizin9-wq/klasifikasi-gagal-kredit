/*
 * Kontrak fitur KreditGuard.
 *
 * Sumber kebenaran untuk 23 fitur input dan aturan preprocessing yang dipakai
 * model BPNN (29 fitur). Jangan mengubah urutan: model dan preprocessor
 * penelitian di-fit terhadap urutan ini.
 */

export const FEATURE_ORDER = Object.freeze([
  "LIMIT_BAL",
  "SEX",
  "EDUCATION",
  "MARRIAGE",
  "AGE",
  "PAY_0",
  "PAY_2",
  "PAY_3",
  "PAY_4",
  "PAY_5",
  "PAY_6",
  "BILL_AMT1",
  "BILL_AMT2",
  "BILL_AMT3",
  "BILL_AMT4",
  "BILL_AMT5",
  "BILL_AMT6",
  "PAY_AMT1",
  "PAY_AMT2",
  "PAY_AMT3",
  "PAY_AMT4",
  "PAY_AMT5",
  "PAY_AMT6",
]);

export const INPUT_FEATURE_COUNT = FEATURE_ORDER.length;
export const TRANSFORMED_FEATURE_COUNT = 29;
export const THRESHOLD = 0.5;
export const MAX_RUPIAH = 9_000_000_000_000_000; // di bawah Number.MAX_SAFE_INTEGER

/* Kode yang tidak terdokumentasi dipetakan sebelum encoding. */
export const EDUCATION_REMAP = Object.freeze({ 0: 4, 5: 4, 6: 4 });
export const MARRIAGE_REMAP = Object.freeze({ 0: 3 });

export const AMOUNT_FIELDS = Object.freeze([
  "LIMIT_BAL",
  "BILL_AMT1",
  "BILL_AMT2",
  "BILL_AMT3",
  "BILL_AMT4",
  "BILL_AMT5",
  "BILL_AMT6",
  "PAY_AMT1",
  "PAY_AMT2",
  "PAY_AMT3",
  "PAY_AMT4",
  "PAY_AMT5",
  "PAY_AMT6",
]);

export const BILL_FIELDS = Object.freeze([
  "BILL_AMT1",
  "BILL_AMT2",
  "BILL_AMT3",
  "BILL_AMT4",
  "BILL_AMT5",
  "BILL_AMT6",
]);

export const MONEY_FIELDS = new Set(AMOUNT_FIELDS);
export const BILL_FIELD_SET = new Set(BILL_FIELDS);
export const NON_NEGATIVE_AMOUNT_FIELDS = Object.freeze(
  AMOUNT_FIELDS.filter((name) => !BILL_FIELD_SET.has(name))
);

export const FEATURE_LABELS = Object.freeze({
  LIMIT_BAL: "Limit kredit",
  SEX: "Jenis kelamin",
  EDUCATION: "Pendidikan",
  MARRIAGE: "Status pernikahan",
  AGE: "Usia",
  PAY_0: "Status bayar bulan ke-1",
  PAY_2: "Status bayar bulan ke-2",
  PAY_3: "Status bayar bulan ke-3",
  PAY_4: "Status bayar bulan ke-4",
  PAY_5: "Status bayar bulan ke-5",
  PAY_6: "Status bayar bulan ke-6",
  BILL_AMT1: "Tagihan bulan ke-1",
  BILL_AMT2: "Tagihan bulan ke-2",
  BILL_AMT3: "Tagihan bulan ke-3",
  BILL_AMT4: "Tagihan bulan ke-4",
  BILL_AMT5: "Tagihan bulan ke-5",
  BILL_AMT6: "Tagihan bulan ke-6",
  PAY_AMT1: "Pembayaran bulan ke-1",
  PAY_AMT2: "Pembayaran bulan ke-2",
  PAY_AMT3: "Pembayaran bulan ke-3",
  PAY_AMT4: "Pembayaran bulan ke-4",
  PAY_AMT5: "Pembayaran bulan ke-5",
  PAY_AMT6: "Pembayaran bulan ke-6",
});

export const EDUCATION_LABELS = Object.freeze({
  1: "Pascasarjana / S2–S3",
  2: "Universitas / S1",
  3: "SMA / sederajat",
  4: "Lainnya / tidak diketahui",
});

export const MARRIAGE_LABELS = Object.freeze({
  1: "Menikah",
  2: "Belum menikah",
  3: "Lainnya / tidak diketahui",
});

export const SEX_LABELS = Object.freeze({
  1: "Laki-laki",
  2: "Perempuan",
});

export const PAY_LABELS = Object.freeze({
  "-2": "Tidak ada tagihan",
  "-1": "Dibayar penuh",
  0: "Pembayaran minimum",
  1: "Terlambat 1 bulan",
  2: "Terlambat 2 bulan",
  3: "Terlambat 3 bulan",
  4: "Terlambat 4 bulan",
  5: "Terlambat 5 bulan",
  6: "Terlambat 6 bulan",
  7: "Terlambat 7 bulan",
  8: "Terlambat 8 bulan",
  9: "Terlambat 9 bulan",
});

/*
 * Baris netral untuk self-test artifact saat halaman dimuat.
 * Harus sama dengan VALIDATION_SAMPLE di scripts/export_onnx.py.
 */
export const VALIDATION_SAMPLE = Object.freeze({
  LIMIT_BAL: 500_000,
  SEX: 1,
  EDUCATION: 2,
  MARRIAGE: 2,
  AGE: 35,
  PAY_0: 0,
  PAY_2: 0,
  PAY_3: 0,
  PAY_4: 0,
  PAY_5: 0,
  PAY_6: 0,
  BILL_AMT1: 25_000,
  BILL_AMT2: 24_000,
  BILL_AMT3: 23_000,
  BILL_AMT4: 22_000,
  BILL_AMT5: 21_000,
  BILL_AMT6: 20_000,
  PAY_AMT1: 5_000,
  PAY_AMT2: 5_000,
  PAY_AMT3: 5_000,
  PAY_AMT4: 5_000,
  PAY_AMT5: 5_000,
  PAY_AMT6: 5_000,
});

/**
 * Petakan kode kategori sesuai preprocessing penelitian.
 * Idempoten dan tidak memutasi input.
 */
export function applyCategoryMapping(values) {
  const mapped = { ...values };
  const education = Number(mapped.EDUCATION);
  const marriage = Number(mapped.MARRIAGE);
  mapped.EDUCATION = EDUCATION_REMAP[education] ?? education;
  mapped.MARRIAGE = MARRIAGE_REMAP[marriage] ?? marriage;
  return mapped;
}

/** Kembalikan nilai dalam urutan 23 fitur yang dilatih model. */
export function orderedRow(values) {
  return FEATURE_ORDER.map((name) => {
    const value = Number(values[name]);
    if (!Number.isFinite(value)) {
      throw new Error(`Nilai fitur ${name} tidak valid.`);
    }
    return value;
  });
}

/** Validasi payload 23 fitur. Mengembalikan daftar pesan error. */
export function validatePayload(values) {
  const errors = [];
  const check = (name, ok, message) => {
    if (!ok) errors.push(`${name}: ${message}`);
  };

  for (const name of FEATURE_ORDER) {
    const raw = values[name];
    check(name, raw !== undefined && raw !== null && raw !== "", "wajib diisi");
  }
  if (errors.length) return errors;

  const int = (name) => Number(values[name]);
  const inRange = (value, min, max) =>
    Number.isInteger(value) && value >= min && value <= max;

  check("LIMIT_BAL", inRange(int("LIMIT_BAL"), 0, MAX_RUPIAH), "nominal Rupiah tidak valid");
  check("SEX", [1, 2].includes(int("SEX")), "harus 1 atau 2");
  check("EDUCATION", inRange(int("EDUCATION"), 0, 6), "harus 0–6");
  check("MARRIAGE", inRange(int("MARRIAGE"), 0, 3), "harus 0–3");
  check("AGE", inRange(int("AGE"), 18, 100), "harus 18–100 tahun");

  for (const name of ["PAY_0", "PAY_2", "PAY_3", "PAY_4", "PAY_5", "PAY_6"]) {
    check(name, inRange(int(name), -2, 9), "harus −2 sampai 9");
  }
  for (const name of BILL_FIELDS) {
    check(name, inRange(int(name), -MAX_RUPIAH, MAX_RUPIAH), "nominal Rupiah tidak valid");
  }
  for (const name of ["PAY_AMT1", "PAY_AMT2", "PAY_AMT3", "PAY_AMT4", "PAY_AMT5", "PAY_AMT6"]) {
    check(name, inRange(int(name), 0, MAX_RUPIAH), "harus nominal tidak negatif");
  }

  return errors;
}
