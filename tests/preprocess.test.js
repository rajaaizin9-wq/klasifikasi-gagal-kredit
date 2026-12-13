import test from "node:test";
import assert from "node:assert/strict";

import {
  AMOUNT_FIELDS,
  FEATURE_ORDER,
  applyCategoryMapping,
} from "../frontend/assets/js/contract.js";
import {
  buildModelInput,
  extractProbabilities,
} from "../frontend/assets/js/preprocess.js";

function payload(overrides = {}) {
  return {
    LIMIT_BAL: 5_000_000,
    SEX: 1,
    EDUCATION: 5,
    MARRIAGE: 0,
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

test("buildModelInput menghasilkan 23 fitur terurut dan TWD", () => {
  const rate = 500;
  const { row, converted } = buildModelInput(payload(), rate);

  assert.equal(row.length, 23);
  assert.ok(row instanceof Float32Array);
  assert.equal(converted.LIMIT_BAL, 10_000);
  assert.equal(converted.BILL_AMT2, -100);

  const limitIndex = FEATURE_ORDER.indexOf("LIMIT_BAL");
  assert.equal(row[limitIndex], 10_000);

  // Mapping diterapkan sebelum masuk model.
  const educationIndex = FEATURE_ORDER.indexOf("EDUCATION");
  const marriageIndex = FEATURE_ORDER.indexOf("MARRIAGE");
  assert.equal(row[educationIndex], 4);
  assert.equal(row[marriageIndex], 3);
});

test("nilai PAY negatif dipertahankan", () => {
  const { row } = buildModelInput(payload(), 1);
  assert.equal(row[FEATURE_ORDER.indexOf("PAY_0")], -1);
});

test("semua field moneter dikonversi satu kali", () => {
  const { converted } = buildModelInput(payload(), 400);
  for (const field of AMOUNT_FIELDS) {
    assert.ok(field in converted, `${field} dikonversi`);
  }
  assert.equal(converted.BILL_AMT1, 2500);
});

test("mapping kategori dihitung dari nilai mentah", () => {
  const mapped = applyCategoryMapping(payload());
  assert.equal(mapped.EDUCATION, 4);
  assert.equal(mapped.MARRIAGE, 3);
});

test("extractProbabilities mendukung sigmoid satu keluaran", () => {
  assert.deepEqual(extractProbabilities([0.25]), {
    probability0: 0.75,
    probability1: 0.25,
  });
});

test("extractProbabilities mendukung dua probabilitas dan softmax", () => {
  const probabilities = extractProbabilities([0.3, 0.7]);
  assert.equal(probabilities.probability1, 0.7);

  const logits = extractProbabilities([0, 0]);
  assert.equal(logits.probability1, 0.5);
});

test("extractProbabilities menolak bentuk keluaran lain", () => {
  assert.throws(() => extractProbabilities([0.1, 0.2, 0.3]), /tidak didukung/);
});
