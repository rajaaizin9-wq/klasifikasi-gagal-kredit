/*
 * Inferensi ONNX di browser (onnxruntime-web, backend WASM).
 *
 * Satu preprocessor (23 -> 29 fitur) dipakai bersama beberapa model kandidat
 * (29 -> probabilitas). Semua artifact diverifikasi dengan SHA-256 dari
 * meta.json lalu diuji dengan satu sampel validasi sebelum dipakai.
 */

import { CONFIG } from "./config.js";
import {
  THRESHOLD,
  TRANSFORMED_FEATURE_COUNT,
  VALIDATION_SAMPLE,
} from "./contract.js";
import { buildModelInput, extractProbabilities } from "./preprocess.js";

let ortPromise = null;

async function loadOrt() {
  if (!ortPromise) {
    ortPromise = (async () => {
      let ort;
      try {
        ort = await import(`${CONFIG.ORT_BASE}ort.min.mjs`);
      } catch {
        throw new Error(
          "Runtime ONNX tidak dapat dimuat dari CDN. Periksa koneksi internet."
        );
      }
      ort.env.wasm.wasmPaths = CONFIG.ORT_BASE;
      ort.env.wasm.numThreads = 1;
      ort.env.logLevel = "error";
      return ort;
    })().catch((error) => {
      ortPromise = null;
      throw error;
    });
  }
  return ortPromise;
}

async function fetchBuffer(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`Gagal mengunduh ${url} (HTTP ${response.status}).`);
    }
    return await response.arrayBuffer();
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error(`Waktu unduh ${url} habis.`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url) {
  const buffer = await fetchBuffer(url);
  try {
    return JSON.parse(new TextDecoder("utf-8").decode(buffer));
  } catch {
    throw new Error(`Berkas ${url} bukan JSON yang valid.`);
  }
}

async function sha256Hex(buffer) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) return null;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function verifyIntegrity(name, buffer, expected, actual) {
  if (!expected || !actual) return;
  if (actual !== expected) {
    throw new Error(
      `Integritas ${name} tidak cocok (SHA-256 berbeda). Ekspor ulang artifact.`
    );
  }
}

/** Validasi kontrak meta.json sebelum artifact diunduh. */
export function validateMeta(meta) {
  if (!meta || typeof meta !== "object") {
    throw new Error("meta.json tidak valid.");
  }
  if (Number(meta.input_features) !== 23) {
    throw new Error("Model harus menerima 23 fitur input.");
  }
  if (Number(meta.transformed_features) !== TRANSFORMED_FEATURE_COUNT) {
    throw new Error(
      `Preprocessor harus menghasilkan ${TRANSFORMED_FEATURE_COUNT} fitur.`
    );
  }
  if (Number(meta.threshold) !== 0.5) {
    throw new Error("Threshold model harus 0,50.");
  }
  return meta;
}

/** Daftar model kandidat dari meta.json, tanpa duplikasi ID. */
export function normalizeModelList(meta) {
  const source = meta && Array.isArray(meta.models) ? meta.models : [];
  if (!source.length) {
    throw new Error("meta.json tidak memuat model kandidat.");
  }
  const seen = new Set();
  return source.map((model) => {
    const id = String((model && model.id) || "").trim();
    if (!id) throw new Error("meta.json memuat model tanpa id.");
    if (seen.has(id)) throw new Error(`meta.json memuat id model ganda: ${id}.`);
    seen.add(id);
    if (!model.file) throw new Error(`Model ${id} tidak memiliki berkas ONNX.`);

    const probability =
      model.validation && Number(model.validation.probability_class_1);
    return {
      id,
      label: model.label || id,
      file: model.file,
      architecture: model.architecture || null,
      params: Number(model.params) || null,
      lossChart: model.loss_chart || null,
      metrics: model.metrics || null,
      sha256: model.sha256 || null,
      expectedProbability1: Number.isFinite(probability) ? probability : null,
    };
  });
}

/** Pilih model berdasarkan ID, jatuh ke model pertama bila tidak dikenal. */
export function pickModel(models, preferredId) {
  if (!Array.isArray(models) || models.length === 0) {
    throw new Error("Tidak ada model yang tersedia.");
  }
  return models.find((model) => model.id === preferredId) || models[0];
}

export class Predictor {
  constructor(config = CONFIG) {
    this.config = config;
    this.state = "idle";
    this.error = null;
    this.meta = null;
    this.models = [];
    this._ort = null;
    this._preprocessor = null;
    this._sessions = new Map();
  }

  get ready() {
    return this.state === "ready";
  }

  async load() {
    if (this.state === "ready") return this.meta;
    if (this.state === "loading") throw new Error("Model sedang dimuat.");
    this.state = "loading";
    this.error = null;

    const base = this.config.MODEL_BASE.replace(/\/+$/, "");
    try {
      let meta;
      try {
        meta = await fetchJson(`${base}/${this.config.META_FILE}`);
      } catch (error) {
        throw new Error(
          `${error.message} Ekspor artifact dengan scripts/export_onnx.py lalu deploy ulang.`
        );
      }
      validateMeta(meta);
      const models = normalizeModelList(meta);
      const preprocessorFile =
        (meta.preprocessor && meta.preprocessor.file) || this.config.PREPROCESSOR_FILE;

      const [preprocessorBuffer, ...modelBuffers] = await Promise.all([
        fetchBuffer(`${base}/${preprocessorFile}`),
        ...models.map((model) => fetchBuffer(`${base}/${model.file}`)),
      ]);

      verifyIntegrity(
        "preprocessor ONNX",
        preprocessorBuffer,
        meta.preprocessor && meta.preprocessor.sha256,
        await sha256Hex(preprocessorBuffer)
      );

      const ort = await loadOrt();
      const options = {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
        executionMode: "sequential",
      };

      const preprocessor = await ort.InferenceSession.create(
        preprocessorBuffer,
        options
      );

      for (let index = 0; index < models.length; index += 1) {
        const model = models[index];
        verifyIntegrity(
          `model ${model.label}`,
          modelBuffers[index],
          model.sha256,
          await sha256Hex(modelBuffers[index])
        );
        this._sessions.set(
          model.id,
          await ort.InferenceSession.create(modelBuffers[index], options)
        );
      }

      this._ort = ort;
      this._preprocessor = preprocessor;
      this.meta = meta;
      this.models = models;

      await this._selfTest(models);
      this.state = "ready";
      return meta;
    } catch (error) {
      this.state = "error";
      this.error = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  async _selfTest(models) {
    const { row } = buildModelInput({ ...VALIDATION_SAMPLE }, 1); // sampel dalam TWD
    const transformed = await this._transform(row);

    for (const model of models) {
      if (model.expectedProbability1 === null) continue;
      const { probability1 } = await this._inferModel(model, transformed);
      if (Math.abs(probability1 - model.expectedProbability1) > 1e-3) {
        throw new Error(
          `Self-test model ${model.label} gagal: keluaran ONNX berbeda dari artifact asli.`
        );
      }
    }
  }

  async _transform(inputRow) {
    const ort = this._ort;
    const input = new ort.Tensor("float32", inputRow, [1, inputRow.length]);
    const outputs = await this._preprocessor.run({
      [this._preprocessor.inputNames[0]]: input,
    });
    const tensor = outputs[this._preprocessor.outputNames[0]];
    const transformed = Float32Array.from(tensor.data);

    if (transformed.length !== TRANSFORMED_FEATURE_COUNT) {
      throw new Error(
        `Preprocessor menghasilkan ${transformed.length} fitur, seharusnya ${TRANSFORMED_FEATURE_COUNT}.`
      );
    }
    if (!transformed.every(Number.isFinite)) {
      throw new Error("Preprocessing menghasilkan nilai tidak valid.");
    }
    return transformed;
  }

  async _inferModel(model, transformed) {
    const session = this._sessions.get(model.id);
    if (!session) {
      throw new Error(`Sesi ONNX untuk model ${model.id} tidak tersedia.`);
    }
    const ort = this._ort;
    const input = new ort.Tensor("float32", transformed, [
      1,
      TRANSFORMED_FEATURE_COUNT,
    ]);
    const outputs = await session.run({ [session.inputNames[0]]: input });
    const tensor = outputs[session.outputNames[0]];
    return extractProbabilities(tensor.data);
  }

  async predict(values, rate, modelId, { currency = "idr" } = {}) {
    if (!this.ready) {
      throw new Error(this.error || "Model ONNX belum siap.");
    }
    const model = pickModel(this.models, modelId);
    const divisor = currency === "twd" ? 1 : rate && rate.idr_per_twd;
    const { row, converted } = buildModelInput(values, divisor);
    const transformed = await this._transform(row);
    const result = await this._inferModel(model, transformed);
    return {
      probability0: result.probability0,
      probability1: result.probability1,
      prediction: result.probability1 >= THRESHOLD ? 1 : 0,
      transformed: Array.from(transformed),
      converted,
      modelInput: Array.from(row),
      model: { id: model.id, label: model.label, file: model.file },
    };
  }
}

export async function createPredictor(config = CONFIG) {
  const predictor = new Predictor(config);
  await predictor.load();
  return predictor;
}
