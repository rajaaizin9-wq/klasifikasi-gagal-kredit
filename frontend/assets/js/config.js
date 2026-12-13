/*
 * Konfigurasi frontend — TIDAK berisi kredensial rahasia.
 *
 * Ganti API_BASE_URL dengan URL backend Abasthan sebelum deploy ke GitHub Pages.
 * Contoh: "https://kreditguard-api.abasthan.app"
 * Jangan menambahkan service role key / Supabase secret di file ini.
 */
window.KREDIT_CONFIG = (function () {
  const isLocal =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1" ||
    window.location.protocol === "file:";

  return {
    API_BASE_URL: isLocal
      ? "http://127.0.0.1:8000"
      : "https://GANTI-APP-ANDA.abasthan.app",
    REQUEST_TIMEOUT_MS: 45000,
  };
})();
