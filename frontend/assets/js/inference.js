/*
 * Inferensi ONNX di browser (onnxruntime-web, backend WASM).
 *
 * Dua artifact publik dimuat: preprocessor.onnx (23 -> 29 fitur) dan
 * model.onnx (29 -> probabilitas). Keduanya diverifikasi dengan SHA-256 dari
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

export class Predictor {
  constructor(config = CONFIG) {
    this.config = config;
    this.state = "idle";
    this.error = null;
    this.meta = null;
    this._ort = null;
    this._preprocessor = null;
    this._model = null;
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
      this._validateMeta(meta);

      const [preprocessorBuffer, modelBuffer] = await Promise.all([
        fetchBuffer(`${base}/${this.config.PREPROCESSOR_FILE}`),
        fetchBuffer(`${base}/${this.config.MODEL_FILE}`),
      ]);

      const artifacts = meta.artifacts || {};
      verifyIntegrity(
        "preprocessor ONNX",
        preprocessorBuffer,
        artifacts.preprocessor && artifacts.preprocessor.sha256,
        await sha256Hex(preprocessorBuffer)
      );
      verifyIntegrity(
        "model ONNX",
        modelBuffer,
        artifacts.model && artifacts.model.sha256,
        await sha256Hex(modelBuffer)
      );

      const ort = await loadOrt();
      const options = {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
        executionMode: "sequential",
      };
      const [preprocessor, model] = await Promise.all([
        ort.InferenceSession.create(preprocessorBuffer, options),
        ort.InferenceSession.create(modelBuffer, options),
      ]);

      this._ort = ort;
      this._preprocessor = preprocessor;
      this._model = model;
      this.meta = meta;

      await this._selfTest(meta);
      this.state = "ready";
      return meta;
    } catch (error) {
      this.state = "error";
      this.error = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  _validateMeta(meta) {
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
  }

  async _selfTest(meta) {
    const expected = meta.validation && Number(meta.validation.probability_class_1);
    if (!Number.isFinite(expected)) return;

    const sample = { ...VALIDATION_SAMPLE };
    const { row } = buildModelInput(sample, 1); // sampel sudah dalam TWD
    const { probability1 } = await this._infer(row);
    if (Math.abs(probability1 - expected) > 1e-3) {
      throw new Error(
        "Self-test model gagal: keluaran ONNX berbeda dari artifact asli."
      );
    }
  }

  async _infer(inputRow) {
    const ort = this._ort;
    const preprocessorInput = new ort.Tensor("float32", inputRow, [1, inputRow.length]);
    const preprocessorFeeds = {
      [this._preprocessor.inputNames[0]]: preprocessorInput,
    };
    const preprocessorOutputs = await this._preprocessor.run(preprocessorFeeds);
    const transformedTensor = preprocessorOutputs[this._preprocessor.outputNames[0]];
    const transformed = Float32Array.from(transformedTensor.data);

    if (transformed.length !== TRANSFORMED_FEATURE_COUNT) {
      throw new Error(
        `Preprocessor menghasilkan ${transformed.length} fitur, seharusnya ${TRANSFORMED_FEATURE_COUNT}.`
      );
    }
    if (!transformed.every(Number.isFinite)) {
      throw new Error("Preprocessing menghasilkan nilai tidak valid.");
    }

    const modelInput = new ort.Tensor("float32", transformed, [
      1,
      TRANSFORMED_FEATURE_COUNT,
    ]);
    const modelOutputs = await this._model.run({
      [this._model.inputNames[0]]: modelInput,
    });
    const outputTensor = modelOutputs[this._model.outputNames[0]];
    const probabilities = extractProbabilities(outputTensor.data);

    return { ...probabilities, transformed };
  }

  async predict(values, rate) {
    if (!this.ready) {
      throw new Error(this.error || "Model ONNX belum siap.");
    }
    const { row, converted } = buildModelInput(values, rate.idr_per_twd);
    const result = await this._infer(row);
    return {
      probability0: result.probability0,
      probability1: result.probability1,
      prediction: result.probability1 >= THRESHOLD ? 1 : 0,
      transformed: Array.from(result.transformed),
      converted,
      modelInput: Array.from(row),
    };
  }
}

export async function createPredictor(config = CONFIG) {
  const predictor = new Predictor(config);
  await predictor.load();
  return predictor;
}
