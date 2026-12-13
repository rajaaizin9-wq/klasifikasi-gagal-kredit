import test from "node:test";
import assert from "node:assert/strict";

import { HistoryStore, createHistoryId } from "../frontend/assets/js/history.js";

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}

function record(index, prediction = 0) {
  return {
    id: `id-${index}`,
    predicted_at: new Date(Date.UTC(2026, 11, 13, 0, index)).toISOString(),
    prediction,
    probability_class_0: prediction === 1 ? 0.2 : 0.8,
    probability_class_1: prediction === 1 ? 0.8 : 0.2,
    input: { LIMIT_BAL: 1_000_000, AGE: 30 },
  };
}

test("riwayat baru tersimpan paling depan", () => {
  const store = new HistoryStore({ storage: new MemoryStorage(), limit: 10 });
  store.add(record(1, 0));
  store.add(record(2, 1));

  const items = store.list();
  assert.equal(items.length, 2);
  assert.equal(items[0].id, "id-2");
  assert.deepEqual(store.totals(), { total: 2, class0: 1, class1: 1 });
});

test("riwayat dipotong sesuai limit", () => {
  const store = new HistoryStore({ storage: new MemoryStorage(), limit: 3 });
  for (let index = 0; index < 5; index += 1) store.add(record(index));
  assert.equal(store.list().length, 3);
  assert.equal(store.list()[0].id, "id-4");
});

test("paginasi menghitung irisan dengan benar", () => {
  const store = new HistoryStore({ storage: new MemoryStorage(), limit: 50 });
  for (let index = 0; index < 20; index += 1) store.add(record(index));

  const page = store.page(1, 15);
  assert.equal(page.total, 20);
  assert.equal(page.items.length, 5);
  assert.equal(page.items[0].id, "id-4");
});

test("penyimpanan penuh sebagian tetap menyimpan klasifikasi terbaru", () => {
  const map = new Map();
  let writes = 0;
  const storage = {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      writes += 1;
      if (writes === 1) throw new Error("QuotaExceededError");
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
  const store = new HistoryStore({ storage, limit: 10 });
  const result = store.add(record(1));

  assert.equal(result.saved, true);
  assert.ok(result.warning);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].id, "id-1");
});

test("storage penuh tidak menggagalkan klasifikasi", () => {
  const storage = {
    map: new Map(),
    getItem() {
      return null;
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {},
  };
  const store = new HistoryStore({ storage, limit: 10 });
  const result = store.add(record(1));
  assert.equal(result.saved, false);
  assert.ok(result.warning);
});

test("tanpa localStorage hasil tetap dikembalikan", () => {
  const store = new HistoryStore({ storage: null });
  const result = store.add(record(1));
  assert.equal(result.saved, false);
  assert.match(result.warning, /tidak tersedia/);
  assert.deepEqual(store.list(), []);
});

test("id klasifikasi selalu unik", () => {
  const ids = new Set(Array.from({ length: 5 }, () => createHistoryId()));
  assert.equal(ids.size, 5);
});
