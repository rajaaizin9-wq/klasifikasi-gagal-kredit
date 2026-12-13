/*
 * Riwayat klasifikasi lokal (localStorage). Tidak ada data yang dikirim ke server.
 * Penyimpanan bersifat best-effort: mode privat / kuota penuh tidak boleh
 * menggagalkan hasil klasifikasi.
 */

import { CONFIG } from "./config.js";

const DEFAULT_KEY = "kreditguard.history.v1";

export class HistoryStore {
  constructor(options = {}) {
    this.key = options.key || DEFAULT_KEY;
    this.limit = Number(options.limit ?? CONFIG.HISTORY_LIMIT) || 200;
    this.storage = options.storage ?? safeStorage();
  }

  read() {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return [];
      const items = JSON.parse(raw);
      if (!Array.isArray(items)) return [];
      return items.filter((item) => item && typeof item === "object");
    } catch {
      return [];
    }
  }

  _write(items) {
    if (!this.storage) throw new Error("Penyimpanan browser tidak tersedia.");
    this.storage.setItem(this.key, JSON.stringify(items));
  }

  list() {
    return this.read();
  }

  add(record) {
    if (!this.storage) {
      return { saved: false, warning: "Penyimpanan browser tidak tersedia." };
    }
    const items = this.read();
    items.unshift(record);

    try {
      this._write(items.slice(0, this.limit));
      return { saved: true, warning: null };
    } catch {
      // Coba lagi setelah membuang separuh entri terlama. Entri terbaru
      // (index 0) selalu ikut tersimpan bila percobaan kedua berhasil.
      const trimmed = items.slice(0, Math.max(1, Math.floor(this.limit / 2)));
      const dropped = items.length - trimmed.length;
      try {
        this._write(trimmed);
        return {
          saved: true,
          warning: dropped
            ? `Penyimpanan browser penuh; ${dropped} riwayat lama dibuang.`
            : "Penyimpanan browser penuh; sebagian riwayat lama dibuang.",
        };
      } catch {
        return {
          saved: false,
          warning:
            "Hasil tidak dapat disimpan di browser (mode privat atau kuota penuh).",
        };
      }
    }
  }

  clear() {
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.key);
    } catch {
      /* abaikan */
    }
  }

  totals() {
    const items = this.read();
    let class0 = 0;
    let class1 = 0;
    for (const item of items) {
      if (Number(item.prediction) === 1) class1 += 1;
      else class0 += 1;
    }
    return { total: items.length, class0, class1 };
  }

  page(page = 0, pageSize = 15) {
    const items = this.read();
    const safePage = Math.max(0, Number(page) || 0);
    const size = Math.max(1, Number(pageSize) || 15);
    const start = safePage * size;
    return {
      items: items.slice(start, start + size),
      total: items.length,
      page: safePage,
      pageSize: size,
    };
  }
}

export function createHistoryId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const random = Math.random().toString(16).slice(2, 10);
  return `pred-${Date.now().toString(16)}-${random}`;
}

function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
