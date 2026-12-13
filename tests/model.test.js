import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeModelList,
  pickModel,
  validateMeta,
} from "../frontend/assets/js/inference.js";

function meta(overrides = {}) {
  return {
    input_features: 23,
    transformed_features: 29,
    threshold: 0.5,
    default_model: "e9",
    models: [
      {
        id: "e9",
        label: "E9",
        file: "model_e9.onnx",
        sha256: "abc",
        loss_chart: "loss/e9.png",
        metrics: { accuracy: 0.77, f1_class_1: 0.543, roc_auc: 0.7722 },
        validation: { probability_class_1: 0.0988 },
      },
      {
        id: "e23",
        label: "E23",
        file: "model_e23.onnx",
        validation: { probability_class_1: 0.0813 },
      },
    ],
    ...overrides,
  };
}

test("validateMeta menerima kontrak 23 -> 29 dengan threshold 0,5", () => {
  assert.equal(validateMeta(meta()).threshold, 0.5);
});

test("validateMeta menolak jumlah fitur atau threshold yang salah", () => {
  assert.throws(() => validateMeta(meta({ input_features: 22 })), /23 fitur/);
  assert.throws(() => validateMeta(meta({ transformed_features: 33 })), /29 fitur/);
  assert.throws(() => validateMeta(meta({ threshold: 0.4 })), /0,50/);
});

test("normalizeModelList menormalkan daftar model dan metrik", () => {
  const models = normalizeModelList(meta());
  assert.equal(models.length, 2);
  assert.deepEqual(models[0], {
    id: "e9",
    label: "E9",
    file: "model_e9.onnx",
    architecture: null,
    params: null,
    lossChart: "loss/e9.png",
    metrics: { accuracy: 0.77, f1_class_1: 0.543, roc_auc: 0.7722 },
    sha256: "abc",
    expectedProbability1: 0.0988,
  });
  assert.equal(models[1].expectedProbability1, 0.0813);
  assert.equal(models[1].lossChart, null);
});

test("normalizeModelList menolak daftar kosong, id ganda, dan model tanpa berkas", () => {
  assert.throws(() => normalizeModelList({ models: [] }), /tidak memuat model/);
  assert.throws(
    () =>
      normalizeModelList(
        meta({
          models: [
            { id: "a", file: "a.onnx" },
            { id: "a", file: "b.onnx" },
          ],
        })
      ),
    /id model ganda/
  );
  assert.throws(
    () => normalizeModelList(meta({ models: [{ id: "a", file: "" }] })),
    /tidak memiliki berkas/
  );
});

test("pickModel memilih id yang diminta lalu jatuh ke model pertama", () => {
  const models = normalizeModelList(meta());
  assert.equal(pickModel(models, "e23").id, "e23");
  assert.equal(pickModel(models, "tidak-ada").id, "e9");
  assert.equal(pickModel(models, null).id, "e9");
  assert.throws(() => pickModel([], "e9"), /Tidak ada model/);
});
