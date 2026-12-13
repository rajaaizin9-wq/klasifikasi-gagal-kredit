import test from "node:test";
import assert from "node:assert/strict";

import {
  FxError,
  RateService,
  convertIdrToTwd,
  convertTwdToIdr,
  isRateFresh,
  isRateUsable,
  parseAmountInput,
  parseRatePayload,
  parseRupiahInput,
  parseTwdInput,
  roundTwd,
} from "../frontend/assets/js/fx.js";

const NOW = Date.parse("2026-12-13T10:00:00Z");

function ratePayload(overrides = {}) {
  return {
    result: "success",
    time_last_update_unix: Math.floor(NOW / 1000) - 3600,
    time_last_update_utc: "Sat, 13 Dec 2026 09:00:00 +0000",
    rates: { IDR: 500 },
    ...overrides,
  };
}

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

test("roundTwd membulatkan half-up menjauhi nol", () => {
  assert.equal(roundTwd(1.005), 1.01);
  assert.equal(roundTwd(1.004), 1);
  assert.equal(roundTwd(-1.005), -1.01);
  assert.equal(roundTwd(-0.001), 0);
});

test("parseRupiahInput menerima format Rupiah tanpa desimal", () => {
  assert.equal(parseRupiahInput("Rp 20.000.000"), 20_000_000);
  assert.equal(parseRupiahInput("1 000 000"), 1_000_000);
  assert.equal(parseRupiahInput("1.005"), 1_005);
  assert.equal(parseRupiahInput("0"), 0);
  assert.equal(parseRupiahInput(""), null);
  assert.equal(parseRupiahInput("1,5"), null);
  assert.equal(parseRupiahInput("abc"), null);
});

test("parseRupiahInput menolak minus kecuali field tagihan", () => {
  assert.equal(parseRupiahInput("-5.000"), null);
  assert.equal(parseRupiahInput("-5.000", { allowNegative: true }), -5_000);
  assert.equal(parseRupiahInput("−5.000", { allowNegative: true }), -5_000);
});

test("konversi Rupiah ke TWD memakai dua desimal", () => {
  assert.equal(convertIdrToTwd(10_000, 500), 20);
  assert.equal(convertIdrToTwd(1_000, 3), 333.33);
  assert.equal(convertIdrToTwd(-1_000, 3), -333.33);
  assert.throws(() => convertIdrToTwd(1_000, 0), FxError);
});

test("parseRatePayload menerima kurs segar", () => {
  const rate = parseRatePayload(ratePayload(), { maxAgeHours: 48, now: NOW });
  assert.equal(rate.idr_per_twd, 500);
  assert.equal(rate.base, "TWD");
  assert.equal(rate.quote, "IDR");
  assert.ok(rate.updated_at.startsWith("2026-12-13T09:00:00"));
});

test("parseRatePayload menolak kurs kedaluwarsa dan tidak valid", () => {
  const stale = ratePayload({
    time_last_update_unix: Math.floor(NOW / 1000) - 72 * 3600,
  });
  assert.throws(
    () => parseRatePayload(stale, { maxAgeHours: 48, now: NOW }),
    /kedaluwarsa/
  );

  assert.throws(
    () => parseRatePayload(ratePayload({ rates: {} }), { now: NOW }),
    /tidak tersedia/
  );
  assert.throws(
    () => parseRatePayload(ratePayload({ result: "error" }), { now: NOW }),
    /status gagal/
  );
});

test("parseRatePayload menolak waktu pembaruan di masa depan", () => {
  const future = ratePayload({
    time_last_update_unix: Math.floor(NOW / 1000) + 3600,
  });
  assert.throws(() => parseRatePayload(future, { now: NOW }), /masa depan/);
});

test("isRateFresh mempertimbangkan cache dan umur kurs", () => {
  const rate = parseRatePayload(ratePayload(), { now: NOW });
  assert.equal(
    isRateFresh(rate, { cacheTtlSeconds: 3600, maxAgeHours: 48, now: NOW + 60_000 }),
    true
  );
  assert.equal(
    isRateFresh(rate, { cacheTtlSeconds: 3600, maxAgeHours: 48, now: NOW + 2 * 3600_000 }),
    false
  );
});

test("isRateUsable mengabaikan umur cache tetapi menghormati 48 jam", () => {
  const rate = parseRatePayload(ratePayload(), { now: NOW });
  assert.equal(isRateUsable(rate, { maxAgeHours: 48, now: NOW + 2 * 3600_000 }), true);
  assert.equal(isRateUsable(rate, { maxAgeHours: 48, now: NOW + 72 * 3600_000 }), false);
});

test("RateService memakai cache valid saat jaringan gagal", async () => {
  const realNow = Date.now();
  const storage = new MemoryStorage();
  const cached = {
    ...parseRatePayload(
      ratePayload({
        time_last_update_unix: Math.floor(realNow / 1000) - 3600,
      }),
      { now: realNow }
    ),
    fetched_at: new Date(realNow - 2 * 3600_000).toISOString(),
  };
  storage.setItem("kreditguard.fx.v1", JSON.stringify(cached));

  let calls = 0;
  const service = new RateService({
    url: "https://example.invalid/latest",
    storage,
    fetchImpl: async () => {
      calls += 1;
      throw new Error("offline");
    },
    maxAgeHours: 48,
    cacheTtlSeconds: 3600,
  });

  const rate = await service.getRate();
  assert.equal(rate.idr_per_twd, 500);
  assert.equal(calls, 1);
  assert.equal(service.cachedRate.idr_per_twd, 500);
});

test("RateService memakai cache lalu force mengambil ulang", async () => {
  const storage = new MemoryStorage();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ratePayload() };
  };

  const service = new RateService({
    url: "https://open.er-api.com/v6/latest/TWD",
    storage,
    fetchImpl,
    maxAgeHours: 48,
    cacheTtlSeconds: 3600,
  });

  const first = await service.getRate();
  assert.equal(first.idr_per_twd, 500);
  assert.equal(calls, 1);
  assert.ok(storage.getItem("kreditguard.fx.v1"));

  const second = await service.getRate();
  assert.equal(second.idr_per_twd, 500);
  assert.equal(calls, 1, "cache dipakai");

  await service.getRate({ force: true });
  assert.equal(calls, 2, "force mengambil ulang");
});

test("RateService gagal keras tanpa fallback", async () => {
  const service = new RateService({
    url: "https://example.invalid/latest",
    storage: new MemoryStorage(),
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  await assert.rejects(() => service.getRate(), /HTTP 503/);
});

test("parseTwdInput menerima format TWD dengan ribuan dan desimal", () => {
  assert.equal(parseTwdInput("NT$ 40.000"), 40_000);
  assert.equal(parseTwdInput("TWD 1.250,50"), 1250.5);
  assert.equal(parseTwdInput("1250.75"), 1250.75);
  assert.equal(parseTwdInput("1.000.000"), 1_000_000);
  assert.equal(parseTwdInput("0"), 0);
  assert.equal(parseTwdInput(""), null);
  assert.equal(parseTwdInput("abc"), null);
  assert.equal(parseTwdInput("-500"), null);
  assert.equal(parseTwdInput("-500,25", { allowNegative: true }), -500.25);
});

test("parseAmountInput memilih parser sesuai mata uang", () => {
  assert.equal(parseAmountInput("Rp 10.000", { currency: "idr" }), 10_000);
  assert.equal(parseAmountInput("10,5", { currency: "idr" }), null);
  assert.equal(parseAmountInput("NT$ 10,5", { currency: "twd" }), 10.5);
});

test("convertTwdToIdr mengonversi TWD ke bilangan bulat Rupiah", () => {
  assert.equal(convertTwdToIdr(20, 500), 10_000);
  assert.equal(convertTwdToIdr(10.5, 501), 5_261);
  assert.throws(() => convertTwdToIdr(20, 0), FxError);
});
