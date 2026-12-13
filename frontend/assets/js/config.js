/*
 * Konfigurasi aplikasi statis — tidak ada kredensial.
 *
 * Model ONNX dan kurs diunduh langsung oleh browser. Ubah hanya bila perlu.
 */

export const CONFIG = Object.freeze({
  /* Artifact publik, relatif terhadap index.html. */
  MODEL_BASE: "assets/model",
  MODEL_FILE: "model.onnx",
  PREPROCESSOR_FILE: "preprocessor.onnx",
  META_FILE: "meta.json",

  /* Runtime ONNX dari CDN (versi dipin agar reproducible). */
  ORT_VERSION: "1.20.1",
  ORT_BASE: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/",

  /* Sumber kurs TWD -> IDR. */
  FX_API_URL: "https://open.er-api.com/v6/latest/TWD",
  FX_MAX_AGE_HOURS: 48,
  FX_CACHE_TTL_SECONDS: 3600,
  FX_TIMEOUT_MS: 15000,

  REQUEST_TIMEOUT_MS: 45000,
  HISTORY_LIMIT: 200,
});
