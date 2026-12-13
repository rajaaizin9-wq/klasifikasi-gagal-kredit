import test from "node:test";
import assert from "node:assert/strict";

import {
  FEATURE_ORDER,
  INPUT_FEATURE_COUNT,
  TRANSFORMED_FEATURE_COUNT,
  applyCategoryMapping,
  orderedRow,
  validatePayload,
} from "../frontend/assets/js/contract.js";

function payload(overrides = {}) {
  return {
    LIMIT_BAL: 5_000_000,
    SEX: 1,
    EDUCATION: 2,
    MARRIAGE: 2,
    AGE: 35,
    PAY_0: -1,
    PAY_2: 0,
    PAY_3: 1,
    PAY_4: 2,
    PAY_5: 3,
    PAY_6: 4,
    BILL_AMT1: 1_000_000,
    BILL_AMT2: -50_000,
    BILL_AMT3: 900_000,
    BILL_AMT4: 850_000,
    BILL_AMT5: 800_000,
    BILL_AMT6: 750_000,
    PAY_AMT1: 300_000,
    PAY_AMT2: 0,
    PAY_AMT3: 0,
    PAY_AMT4: 0,
    PAY_AMT5: 0,
    PAY_AMT6: 0,
    ...overrides,
  };
}

test("kontrak memiliki 23 fitur dan 29 fitur hasil preprocessing", () => {
  assert.equal(FEATURE_ORDER.length, 23);
  assert.equal(INPUT_FEATURE_COUNT, 23);
  assert.equal(TRANSFORMED_FEATURE_COUNT, 29);
  assert.deepEqual(FEATURE_ORDER.slice(0, 5), [
    "LIMIT_BAL",
    "SEX",
    "EDUCATION",
    "MARRIAGE",
    "AGE",
  ]);
  assert.equal(FEATURE_ORDER[22], "PAY_AMT6");
});

test("mapping kategori bersifat idempoten dan tidak memutasi input", () => {
  const input = payload({ EDUCATION: 5, MARRIAGE: 0 });
  const mapped = applyCategoryMapping(input);

  assert.equal(mapped.EDUCATION, 4);
  assert.equal(mapped.MARRIAGE, 3);
  assert.equal(input.EDUCATION, 5, "input asli tidak berubah");
  assert.equal(input.MARRIAGE, 0);

  const twice = applyCategoryMapping(mapped);
  assert.equal(twice.EDUCATION, 4);
  assert.equal(twice.MARRIAGE, 3);

  for (const code of [0, 5, 6]) {
    assert.equal(applyCategoryMapping({ ...input, EDUCATION: code }).EDUCATION, 4);
  }
});

test("PAY negatif dipertahankan pada urutan fitur", () => {
  const row = orderedRow(applyCategoryMapping(payload()));
  const index = FEATURE_ORDER.indexOf("PAY_0");
  assert.equal(row[index], -1);
});

test("payload valid tidak menghasilkan error", () => {
  assert.deepEqual(validatePayload(payload()), []);
});

test("payload tidak valid menghasilkan pesan per field", () => {
  const errors = validatePayload(
    payload({ SEX: 3, AGE: 17, PAY_0: 12, PAY_AMT1: -1 })
  );
  assert.ok(errors.some((message) => message.startsWith("SEX")));
  assert.ok(errors.some((message) => message.startsWith("AGE")));
  assert.ok(errors.some((message) => message.startsWith("PAY_0")));
  assert.ok(errors.some((message) => message.startsWith("PAY_AMT1")));
});

test("field hilang dilaporkan sebagai wajib diisi", () => {
  const incomplete = payload();
  delete incomplete.MARRIAGE;
  const errors = validatePayload(incomplete);
  assert.ok(errors.some((message) => message.startsWith("MARRIAGE")));
});
