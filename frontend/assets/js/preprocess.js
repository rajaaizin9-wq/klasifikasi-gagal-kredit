/*
 * Tahap sebelum model: petakan kategori, konversi Rupiah -> TWD, susun 23 fitur
 * dalam urutan latih. One-Hot Encoding dan StandardScaler dijalankan oleh
 * preprocessor.onnx (hasil konversi preprocessor.joblib penelitian).
 */

import {
  AMOUNT_FIELDS,
  INPUT_FEATURE_COUNT,
  applyCategoryMapping,
  orderedRow,
} from "./contract.js";
import { convertAmounts } from "./fx.js";

export function buildModelInput(values, idrPerTwd) {
  const converted = convertAmounts(values, idrPerTwd);
  const mapped = applyCategoryMapping(values);
  const modelValues = { ...mapped };
  for (const field of AMOUNT_FIELDS) {
    modelValues[field] = converted[field];
  }

  const row = Float32Array.from(orderedRow(modelValues));
  if (row.length !== INPUT_FEATURE_COUNT) {
    throw new Error(
      `Input model harus ${INPUT_FEATURE_COUNT} fitur, ditemukan ${row.length}.`
    );
  }
  return { row, converted };
}

/**
 * Ubah keluaran model menjadi P(Class 0) dan P(Class 1).
 * Mendukung satu logit/probabilitas atau dua nilai probabilitas/softmax.
 */
export function extractProbabilities(rawOutput) {
  const output = Array.from(rawOutput, Number);
  let probability1;

  if (output.length === 1) {
    const value = output[0];
    probability1 = value >= 0 && value <= 1
      ? value
      : 1 / (1 + Math.exp(-Math.max(Math.min(value, 60), -60)));
  } else if (output.length === 2) {
    const [first, second] = output;
    const looksLikeProbabilities =
      first >= 0 && first <= 1 &&
      second >= 0 && second <= 1 &&
      Math.abs(first + second - 1) < 1e-4;

    if (looksLikeProbabilities) {
      probability1 = second;
    } else {
      const maximum = Math.max(first, second);
      const expFirst = Math.exp(first - maximum);
      const expSecond = Math.exp(second - maximum);
      probability1 = expSecond / (expFirst + expSecond);
    }
  } else {
    throw new Error("Bentuk keluaran model tidak didukung.");
  }

  if (!Number.isFinite(probability1)) {
    throw new Error("Keluaran model bukan probabilitas yang valid.");
  }
  probability1 = Math.min(1, Math.max(0, probability1));
  return { probability0: 1 - probability1, probability1 };
}
