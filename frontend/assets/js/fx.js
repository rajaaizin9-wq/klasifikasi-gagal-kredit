/*
 * Kurs TWD -> IDR dan konversi nominal Rupiah.
 *
 * Satu kurs dipakai untuk semua nominal pada satu klasifikasi. Kurs kedaluwarsa
 * atau gagal diunduh akan menolak klasifikasi (tanpa fallback statis).
 */

import { AMOUNT_FIELDS, MAX_RUPIAH } from "./contract.js";

export class FxError extends Error {
  constructor(message) {
    super(message);
    this.name = "FxError";
  }
}

/** Bulatkan ke 2 desimal, half-up menjauhi nol (meniru Decimal ROUND_HALF_UP). */
export function roundTwd(value) {
  const scaled = Number(value) * 100;
  if (!Number.isFinite(scaled)) throw new FxError("Nilai konversi tidak valid.");
  // Toleransi menyerap galat biner (mis. 1.005 * 100 = 100.4999...).
  const epsilon = 1e-7 * Math.max(1, Math.abs(scaled));
  const rounded =
    scaled >= 0
      ? Math.floor(scaled + 0.5 + epsilon)
      : Math.ceil(scaled - 0.5 - epsilon);
  const result = rounded / 100;
  return Object.is(result, -0) ? 0 : result;
}

export function convertIdrToTwd(amountIdr, idrPerTwd) {
  const rate = Number(idrPerTwd);
  const amount = Number(amountIdr);
  if (!Number.isFinite(rate) || rate <= 0) throw new FxError("Kurs TWD-IDR tidak valid.");
  if (!Number.isFinite(amount)) throw new FxError("Nominal tidak valid.");
  return roundTwd(amount / rate);
}

/**
 * Baca mata uang Thailand (THB) dari API open.er-api.com/v6/latest/THB.
 * Response berisi rates.IDR = IDR per 1 THB.
 * Konversi ke TWD: thbPerTwd = idrPerTwd / rates.IDR.
 */
export function parseThbRatePayload(payload) {
  if (!payload || typeof payload !== "object") {
    throw new FxError("Respons layanan kurs tidak valid.");
  }
  if (payload.result && payload.result !== "success") {
    throw new FxError("Layanan kurs mengembalikan status gagal.");
  }
  const rateValue = payload.rates && payload.rates.IDR;
  const thbPerIdr = Number(rateValue);
  if (!Number.isFinite(thbPerIdr) || thbPerIdr <= 0) {
    throw new FxError("Kurs IDR tidak tersedia pada respons.");
  }
  // 1 THB = thbPerIdr IDR
  // 1 TWD = idrPerTwd IDR → 1 THB = thbPerIdr / idrPerTwd TWD
  return { thbPerIdr, base: "THB", quote: "IDR" };
}

/**
 * Baca nominal Rupiah dari input teks: hanya digit, titik pemisah ribuan,
 * spasi, dan awalan "Rp" opsional. Desimal dan tanda minus ditolak kecuali
 * field mengizinkan nilai negatif (tagihan).
 */
export function parseRupiahInput(value, { allowNegative = false } = {}) {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const negative = raw.startsWith("-") || raw.startsWith("−");
  if (negative && !allowNegative) return null;

  let body = negative ? raw.slice(1) : raw;
  body = body.replace(/^rp\.?\s*/i, "");
  body = body.replace(/[\s.]/g, "");
  if (!/^\d+$/.test(body)) return null;

  const number = Number(body);
  if (!Number.isSafeInteger(number) || number > MAX_RUPIAH) return null;
  return negative && number !== 0 ? -number : number;
}

/** Konversi 13 field moneter dari Rupiah ke TWD (2 desimal). */
export function convertAmounts(values, idrPerTwd) {
  const converted = {};
  for (const field of AMOUNT_FIELDS) {
    converted[field] = convertIdrToTwd(values[field], idrPerTwd);
  }
  return converted;
}

function parseTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Validasi payload open.er-api.com menjadi objek kurs yang aman dipakai.
 * Melempar FxError bila kurs tidak valid atau kedaluwarsa.
 */
export function parseRatePayload(payload, options = {}) {
  const {
    source = "",
    maxAgeHours = 48,
    now = Date.now(),
  } = options;

  if (!payload || typeof payload !== "object") {
    throw new FxError("Respons layanan kurs tidak valid.");
  }
  if (payload.result && payload.result !== "success") {
    throw new FxError("Layanan kurs mengembalikan status gagal.");
  }

  const rateValue = payload.rates && payload.rates.IDR;
  const idrPerTwd = Number(rateValue);
  if (!Number.isFinite(idrPerTwd) || idrPerTwd <= 0) {
    throw new FxError("Kurs IDR tidak tersedia pada respons.");
  }

  let updatedAt = null;
  if (Number.isFinite(Number(payload.time_last_update_unix)) && Number(payload.time_last_update_unix) > 0) {
    updatedAt = new Date(Number(payload.time_last_update_unix) * 1000);
  } else if (typeof payload.time_last_update_utc === "string") {
    updatedAt = parseTimestamp(payload.time_last_update_utc);
  }
  if (!updatedAt) {
    throw new FxError("Waktu pembaruan kurs tidak tersedia.");
  }

  const nowMs = Number(now);
  if (updatedAt.getTime() > nowMs + 10 * 60 * 1000) {
    throw new FxError("Waktu pembaruan kurs berada di masa depan.");
  }
  const maxAgeMs = Number(maxAgeHours) * 3600 * 1000;
  if (nowMs - updatedAt.getTime() > maxAgeMs) {
    throw new FxError("Kurs dari penyedia sudah kedaluwarsa; klasifikasi dihentikan.");
  }

  let provider = "exchange-rate-api";
  if (source) {
    try {
      provider = new URL(source).hostname || provider;
    } catch {
      /* biarkan default */
    }
  }

  return {
    base: "TWD",
    quote: "IDR",
    idr_per_twd: idrPerTwd,
    updated_at: updatedAt.toISOString(),
    fetched_at: new Date(nowMs).toISOString(),
    source,
    provider,
    max_age_hours: Number(maxAgeHours),
  };
}

/** Kurs masih dalam batas umur provider (default 48 jam), terlepas dari cache. */
export function isRateUsable(rate, options = {}) {
  const { maxAgeHours = 48, now = Date.now() } = options;
  if (!rate) return false;
  const updated = parseTimestamp(rate.updated_at);
  if (!updated) return false;
  const updatedAge = Number(now) - updated.getTime();
  return updatedAge >= 0 && updatedAge <= Number(maxAgeHours) * 3600 * 1000;
}

export function isRateFresh(rate, options = {}) {
  const {
    cacheTtlSeconds = 3600,
    maxAgeHours = 48,
    now = Date.now(),
  } = options;
  if (!isRateUsable(rate, { maxAgeHours, now })) return false;
  const fetched = parseTimestamp(rate.fetched_at);
  if (!fetched) return false;
  const fetchedAge = Number(now) - fetched.getTime();
  return fetchedAge >= 0 && fetchedAge <= Number(cacheTtlSeconds) * 1000;
}

/**
 * Pengambil kurs dengan cache localStorage.
 * fetchImpl/storage dapat diganti pada test.
 */
export class RateService {
  constructor(options = {}) {
    this.url = options.url || "";
    this.maxAgeHours = Number(options.maxAgeHours ?? 48);
    this.cacheTtlSeconds = Number(options.cacheTtlSeconds ?? 3600);
    this.timeoutMs = Number(options.timeoutMs ?? 15000);
    this.storageKey = options.storageKey || "kreditguard.fx.v1";
    this.fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
    this.storage = options.storage ?? safeStorage();
    this._rate = null;
  }

  get cachedRate() {
    return this._rate;
  }

  _readCache() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return null;
      const rate = JSON.parse(raw);
      if (!isRateUsable(rate, { maxAgeHours: this.maxAgeHours })) {
        this.storage.removeItem(this.storageKey);
        return null;
      }
      return rate;
    } catch {
      return null;
    }
  }

  _writeCache(rate) {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(rate));
    } catch {
      /* storage penuh / mode privat: cache bersifat best-effort */
    }
  }

  async _fetch() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let payload;
    try {
      const response = await this.fetchImpl(this.url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        throw new FxError(`Layanan kurs menolak permintaan (HTTP ${response.status}).`);
      }
      payload = await response.json();
    } catch (error) {
      if (error instanceof FxError) throw error;
      if (error && error.name === "AbortError") {
        throw new FxError("Waktu permintaan kurs habis. Coba lagi.");
      }
      throw new FxError("Layanan kurs tidak dapat dihubungi.");
    } finally {
      clearTimeout(timer);
    }

    return parseRatePayload(payload, {
      source: this.url,
      maxAgeHours: this.maxAgeHours,
    });
  }

  async getRate({ force = false } = {}) {
    const freshOptions = {
      cacheTtlSeconds: this.cacheTtlSeconds,
      maxAgeHours: this.maxAgeHours,
    };

    if (!force) {
      if (this._rate && isRateFresh(this._rate, freshOptions)) {
        return this._rate;
      }

      const cached = this._readCache();
      if (cached) {
        if (isRateFresh(cached, freshOptions)) {
          this._rate = cached;
          return cached;
        }
        try {
          const rate = await this._fetch();
          this._rate = rate;
          this._writeCache(rate);
          return rate;
        } catch {
          // Kurs lama masih dalam batas umur 48 jam: tetap dapat dipakai.
          this._rate = cached;
          return cached;
        }
      }
    }

    const rate = await this._fetch();
    this._rate = rate;
    this._writeCache(rate);
    return rate;
  }
}

function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
