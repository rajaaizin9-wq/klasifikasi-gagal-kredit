"""Lazy, single-load TensorFlow model runtime.

TensorFlow and the research artifacts are loaded in one background thread at
startup and kept in memory. Prediction requests only preprocess and infer.
"""

from __future__ import annotations

import logging
import math
import os
import threading
from datetime import UTC, datetime
from typing import Any, Mapping

from ..config import Settings
from ..features import (
    FEATURE_ORDER,
    TRANSFORMED_FEATURE_COUNT,
    VALIDATION_SAMPLE,
    apply_category_mapping,
)
from .storage import ArtifactError, ArtifactStore

logger = logging.getLogger(__name__)


class ModelNotReadyError(RuntimeError):
    pass


class ModelLoadError(RuntimeError):
    pass


class ModelManager:
    def __init__(self, settings: Settings, artifacts: ArtifactStore) -> None:
        self.settings = settings
        self.artifacts = artifacts
        self._state_lock = threading.Lock()
        self._inference_lock = threading.Lock()
        self._state = "idle"
        self._error: str | None = None
        self._loaded_at: datetime | None = None
        self._model: Any = None
        self._preprocessor: Any = None
        self._pd: Any = None
        self._thread: threading.Thread | None = None
        self._model_size: int | None = None
        self._preprocessor_size: int | None = None
        self._transformed_features: int | None = None

    def start(self) -> None:
        with self._state_lock:
            if self._thread is not None and self._thread.is_alive():
                return
            if self._state == "ready":
                return
            self._state = "starting"
            self._thread = threading.Thread(
                target=self._load_safely,
                name="bpnn-model-loader",
                daemon=True,
            )
            self._thread.start()

    def _set_state(self, state: str, error: str | None = None) -> None:
        with self._state_lock:
            self._state = state
            self._error = error

    def _load_safely(self) -> None:
        try:
            self._load()
        except Exception as exc:  # noqa: BLE001 - boundary for background loader
            message = _public_error_message(exc)
            logger.exception("Gagal memuat model BPNN: %s", message)
            self.artifacts.discard_cache(self.settings.model_object)
            self.artifacts.discard_cache(self.settings.preprocessor_object)
            self._set_state("error", message)

    def _load(self) -> None:
        self._set_state("downloading")
        model_artifact = self.artifacts.get_artifact(
            self.settings.model_object,
            expected_sha256=self.settings.model_sha256,
            kind="keras",
        )
        preprocessor_artifact = self.artifacts.get_artifact(
            self.settings.preprocessor_object,
            expected_sha256=self.settings.preprocessor_sha256,
            kind="joblib",
        )

        self._set_state("loading")
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
        os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")
        os.environ.setdefault("CUDA_VISIBLE_DEVICES", "-1")
        os.environ.setdefault("OMP_NUM_THREADS", str(self.settings.tf_num_threads))

        try:
            import joblib
            import numpy as np
            import pandas as pd
            import tensorflow as tf
        except Exception as exc:  # noqa: BLE001
            raise ModelLoadError(
                "Runtime TensorFlow/scikit-learn gagal dimuat. Periksa versi Python "
                "dan requirements.txt."
            ) from exc

        try:
            tf.config.threading.set_intra_op_parallelism_threads(
                self.settings.tf_num_threads
            )
            tf.config.threading.set_inter_op_parallelism_threads(1)
        except Exception:  # noqa: BLE001 - optional performance tuning
            logger.debug("Pengaturan thread TensorFlow tidak dapat diterapkan.")

        preprocessor = joblib.load(preprocessor_artifact.path)
        if not hasattr(preprocessor, "transform"):
            raise ModelLoadError(
                "preprocessor.joblib tidak memiliki method transform()."
            )

        expected_names = getattr(preprocessor, "feature_names_in_", None)
        if expected_names is not None:
            normalized = tuple(str(name) for name in expected_names)
            if normalized != FEATURE_ORDER:
                raise ModelLoadError(
                    "Urutan/nama fitur pada preprocessor.joblib tidak sama dengan "
                    "kontrak 23 fitur aplikasi."
                )

        sample_values = apply_category_mapping(VALIDATION_SAMPLE)
        sample_df = pd.DataFrame(
            [[sample_values[name] for name in FEATURE_ORDER]],
            columns=list(FEATURE_ORDER),
        )
        try:
            transformed = preprocessor.transform(sample_df)
        except Exception as exc:  # noqa: BLE001
            raise ModelLoadError(
                "Preprocessor gagal mentransformasi sampel validasi."
            ) from exc

        transformed = _dense_array(transformed, np)
        if transformed.ndim == 1:
            transformed = transformed.reshape(1, -1)
        if transformed.shape != (1, TRANSFORMED_FEATURE_COUNT):
            raise ModelLoadError(
                "Hasil preprocessing harus memiliki tepat "
                f"{TRANSFORMED_FEATURE_COUNT} fitur, ditemukan {transformed.shape[-1]}."
            )
        if not np.isfinite(transformed).all():
            raise ModelLoadError("Hasil preprocessing mengandung nilai tidak valid.")

        try:
            model = tf.keras.models.load_model(
                str(model_artifact.path),
                compile=False,
            )
        except Exception as exc:  # noqa: BLE001
            raise ModelLoadError(
                "best_model.keras tidak dapat dimuat oleh TensorFlow."
            ) from exc

        input_dim = _last_dimension(getattr(model, "input_shape", None))
        if input_dim is not None and input_dim != TRANSFORMED_FEATURE_COUNT:
            raise ModelLoadError(
                "Model tidak menerima "
                f"{TRANSFORMED_FEATURE_COUNT} fitur hasil preprocessing "
                f"(input model: {input_dim})."
            )

        try:
            raw_output = model(transformed.astype("float32"), training=False)
            probabilities = _extract_probabilities(raw_output, np)
        except Exception as exc:  # noqa: BLE001
            raise ModelLoadError(
                "Model gagal melakukan inferensi uji pada saat pemuatan."
            ) from exc
        if not all(math.isfinite(value) and 0.0 <= value <= 1.0 for value in probabilities):
            raise ModelLoadError("Keluaran model bukan probabilitas yang valid.")

        self._pd = pd
        self._preprocessor = preprocessor
        self._model = model
        self._model_size = model_artifact.size
        self._preprocessor_size = preprocessor_artifact.size
        self._transformed_features = int(transformed.shape[1])
        self._loaded_at = datetime.now(UTC)
        self._set_state("ready")

        logger.info(
            "Model BPNN siap. TensorFlow %s, artifact %s/%s byte, output uji %.4f.",
            getattr(tf, "__version__", "unknown"),
            model_artifact.size,
            preprocessor_artifact.size,
            probabilities[1],
        )

    def predict(self, values: Mapping[str, int | float]) -> tuple[float, float]:
        with self._state_lock:
            if self._state != "ready":
                detail = self._error or f"status model: {self._state}"
                raise ModelNotReadyError(
                    "Model BPNN belum siap. Muat ulang beberapa saat lagi "
                    f"({detail})."
                )
            model = self._model
            preprocessor = self._preprocessor
            pd = self._pd

        mapped_values = apply_category_mapping(values)
        row = [[mapped_values[name] for name in FEATURE_ORDER]]
        data = pd.DataFrame(row, columns=list(FEATURE_ORDER))

        # Satu lock menjaga penggunaan memori dan thread TensorFlow tetap stabil
        # pada instance hosting kecil.
        with self._inference_lock:
            transformed = _dense_array(preprocessor.transform(data), _np())
            if transformed.ndim == 1:
                transformed = transformed.reshape(1, -1)
            if transformed.shape[1] != TRANSFORMED_FEATURE_COUNT:
                raise ModelNotReadyError(
                    "Jumlah fitur hasil preprocessing berubah dan tidak valid."
                )
            output = model(transformed.astype("float32"), training=False)
            probabilities = _extract_probabilities(output, _np())

        probability_1 = probabilities[1]
        probability_0 = 1.0 - probability_1
        return probability_0, probability_1

    def snapshot(self) -> dict[str, Any]:
        with self._state_lock:
            data: dict[str, Any] = {
                "state": self._state,
                "ready": self._state == "ready",
                "error": self._error,
                "loaded_at": self._loaded_at.isoformat() if self._loaded_at else None,
                "version": self.settings.model_version,
                "runtime": "TensorFlow / Keras",
                "input_features": len(FEATURE_ORDER),
                "transformed_features": self._transformed_features,
                "threshold": 0.5,
                "artifact_sizes": {
                    "best_model.keras": self._model_size,
                    "preprocessor.joblib": self._preprocessor_size,
                },
            }
        return data


def _dense_array(value: Any, np: Any) -> Any:
    if hasattr(value, "toarray"):
        value = value.toarray()
    return np.asarray(value, dtype="float32")


def _last_dimension(shape: Any) -> int | None:
    if isinstance(shape, list) and shape:
        shape = shape[0]
    if isinstance(shape, tuple) and shape and isinstance(shape[-1], int):
        return shape[-1]
    return None


def _extract_probabilities(raw_output: Any, np: Any) -> tuple[float, float]:
    output = np.asarray(raw_output, dtype="float64").reshape(-1)
    if output.size == 1:
        value = float(output[0])
        if 0.0 <= value <= 1.0:
            probability_1 = value
        else:
            probability_1 = 1.0 / (1.0 + math.exp(-max(min(value, 60.0), -60.0)))
    elif output.size == 2:
        first, second = float(output[0]), float(output[1])
        if (
            0.0 <= first <= 1.0
            and 0.0 <= second <= 1.0
            and abs((first + second) - 1.0) < 1e-4
        ):
            probability_1 = second
        else:
            # Softmax untuk output dua kelas yang belum dinormalisasi.
            maximum = max(first, second)
            exp_first = math.exp(first - maximum)
            exp_second = math.exp(second - maximum)
            probability_1 = exp_second / (exp_first + exp_second)
    else:
        raise ModelLoadError("Bentuk keluaran model tidak didukung.")

    probability_1 = max(0.0, min(1.0, probability_1))
    return 1.0 - probability_1, probability_1


def _np() -> Any:
    import numpy as np

    return np


def _public_error_message(exc: Exception) -> str:
    if isinstance(exc, (ModelLoadError, ArtifactError, ModelNotReadyError)):
        return str(exc)
    return "Terjadi kesalahan internal saat memuat artifact model."
