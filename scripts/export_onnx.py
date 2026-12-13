"""Konversi artifact penelitian ke ONNX untuk situs statis KreditGuard.

Input:
    preprocessor.joblib                     pipeline sklearn (23 -> 29 fitur)
    model_E9_A6_lr0.01_bs16.keras           model BPNN kandidat 1
    model_E22_A5_lr0.0001_bs16.keras        model BPNN kandidat 2
    model_E23_A5_lr0.0001_bs32.keras        model BPNN kandidat 3

Output (default: frontend/assets/model/):
    preprocessor.onnx         One-Hot Encoding + StandardScaler
    model_<id>.onnx           satu berkas per model kandidat
    loss/<nama>.png           grafik loss tiap model (opsional)
    meta.json                 kontrak, hash, metrik, dan sampel validasi

Jalankan pada Python 3.11 dengan requirements-export.txt:

    python scripts/export_onnx.py --preprocessor preprocessor.joblib \
        --model e9=model_E9_A6_lr0.01_bs16.keras \
        --model e22=model_E22_A5_lr0.0001_bs16.keras \
        --model e23=model_E23_A5_lr0.0001_bs32.keras \
        --loss e9=loss_E9_A6_lr0.01_bs16.png \
        --test-x X_test.npy --test-y y_test.npy

Model Keras diekspor ke SavedModel lebih dulu, lalu dikonversi tf2onnx.
Script memvalidasi hasil konversi secara numerik terhadap artifact asli dan
berhenti dengan error bila ada selisih di atas toleransi.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping

# Harus sama dengan FEATURE_ORDER di frontend/assets/js/contract.js.
FEATURE_ORDER: tuple[str, ...] = (
    "LIMIT_BAL",
    "SEX",
    "EDUCATION",
    "MARRIAGE",
    "AGE",
    "PAY_0",
    "PAY_2",
    "PAY_3",
    "PAY_4",
    "PAY_5",
    "PAY_6",
    "BILL_AMT1",
    "BILL_AMT2",
    "BILL_AMT3",
    "BILL_AMT4",
    "BILL_AMT5",
    "BILL_AMT6",
    "PAY_AMT1",
    "PAY_AMT2",
    "PAY_AMT3",
    "PAY_AMT4",
    "PAY_AMT5",
    "PAY_AMT6",
)

INPUT_FEATURE_COUNT = 23
TRANSFORMED_FEATURE_COUNT = 29
THRESHOLD = 0.5
EDUCATION_REMAP = {0: 4, 5: 4, 6: 4}
MARRIAGE_REMAP = {0: 3}

AMOUNT_FIELDS: tuple[str, ...] = (
    "LIMIT_BAL",
    "BILL_AMT1",
    "BILL_AMT2",
    "BILL_AMT3",
    "BILL_AMT4",
    "BILL_AMT5",
    "BILL_AMT6",
    "PAY_AMT1",
    "PAY_AMT2",
    "PAY_AMT3",
    "PAY_AMT4",
    "PAY_AMT5",
    "PAY_AMT6",
)

# Harus sama dengan VALIDATION_SAMPLE di frontend/assets/js/contract.js.
# Nilai nominal sudah dalam TWD (bukan Rupiah) agar self-test tidak butuh kurs.
VALIDATION_SAMPLE: dict[str, int] = {
    "LIMIT_BAL": 500_000,
    "SEX": 1,
    "EDUCATION": 2,
    "MARRIAGE": 2,
    "AGE": 35,
    "PAY_0": 0,
    "PAY_2": 0,
    "PAY_3": 0,
    "PAY_4": 0,
    "PAY_5": 0,
    "PAY_6": 0,
    "BILL_AMT1": 25_000,
    "BILL_AMT2": 24_000,
    "BILL_AMT3": 23_000,
    "BILL_AMT4": 22_000,
    "BILL_AMT5": 21_000,
    "BILL_AMT6": 20_000,
    "PAY_AMT1": 5_000,
    "PAY_AMT2": 5_000,
    "PAY_AMT3": 5_000,
    "PAY_AMT4": 5_000,
    "PAY_AMT5": 5_000,
    "PAY_AMT6": 5_000,
}


def apply_category_mapping(values: Mapping[str, Any]) -> dict[str, Any]:
    mapped = dict(values)
    education = int(mapped["EDUCATION"])
    marriage = int(mapped["MARRIAGE"])
    mapped["EDUCATION"] = EDUCATION_REMAP.get(education, education)
    mapped["MARRIAGE"] = MARRIAGE_REMAP.get(marriage, marriage)
    return mapped


def ordered_row(values: Mapping[str, Any]) -> list[Any]:
    missing = [name for name in FEATURE_ORDER if name not in values]
    if missing:
        raise SystemExit(f"Kontrak fitur tidak lengkap, hilang: {', '.join(missing)}")
    return [values[name] for name in FEATURE_ORDER]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_preprocessor(path: Path):
    import joblib

    try:
        preprocessor = joblib.load(path)
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(f"preprocessor.joblib tidak dapat dimuat: {exc}") from exc
    if not hasattr(preprocessor, "transform"):
        raise SystemExit("preprocessor.joblib tidak memiliki method transform().")

    names = getattr(preprocessor, "feature_names_in_", None)
    if names is not None:
        normalized = tuple(str(name) for name in names)
        if normalized != FEATURE_ORDER:
            raise SystemExit(
                "Urutan 23 fitur pada preprocessor tidak sama dengan kontrak.\n"
                f"  preprocessor: {normalized}\n  kontrak     : {FEATURE_ORDER}"
            )
    return preprocessor


def convert_preprocessor(preprocessor, opset: int):
    from skl2onnx import to_onnx
    from skl2onnx.common.data_types import FloatTensorType

    # ColumnTransformer yang di-fit pada DataFrame memilih kolom berdasarkan
    # nama, sehingga skl2onnx membutuhkan satu input per nama kolom.
    feature_names = getattr(preprocessor, "feature_names_in_", None)
    if feature_names is not None:
        initial_types = [
            (str(name), FloatTensorType([None, 1])) for name in feature_names
        ]
    else:
        initial_types = [("input", FloatTensorType([None, INPUT_FEATURE_COUNT]))]

    try:
        onnx_model = to_onnx(
            preprocessor,
            initial_types=initial_types,
            target_opset=opset,
        )
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(
            "Preprocessor gagal dikonversi ke ONNX. Pastikan skl2onnx mendukung "
            f"tipe pipeline-nya.\nDetail: {exc}"
        ) from exc

    initializer_names = {value.name for value in onnx_model.graph.initializer}
    input_names = [
        value.name for value in onnx_model.graph.input if value.name not in initializer_names
    ]
    if input_names == ["input"]:
        return onnx_model

    if len(input_names) == INPUT_FEATURE_COUNT and set(input_names) == set(FEATURE_ORDER):
        return merge_feature_inputs(onnx_model)

    raise SystemExit(
        "Bentuk input preprocessor ONNX tidak dikenali: "
        f"{input_names}. Harus satu tensor 23 fitur atau 23 kolom bernama."
    )


def merge_feature_inputs(onnx_model):
    """Gabungkan 23 input kolom menjadi satu tensor [N, 23] untuk browser."""
    import numpy as np
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    graph = onnx_model.graph
    feature_input_names = {value.name for value in graph.input} & set(FEATURE_ORDER)

    column_nodes = []
    initializers = []
    for index, name in enumerate(FEATURE_ORDER):
        if name not in feature_input_names:
            raise SystemExit(f"Input kolom '{name}' tidak ditemukan pada preprocessor ONNX.")

        starts = numpy_helper.from_array(np.asarray([index], dtype=np.int64), f"merge_starts_{index}")
        ends = numpy_helper.from_array(np.asarray([index + 1], dtype=np.int64), f"merge_ends_{index}")
        axes = numpy_helper.from_array(np.asarray([1], dtype=np.int64), f"merge_axes_{index}")
        initializers.extend([starts, ends, axes])
        column_nodes.append(
            helper.make_node(
                "Slice",
                ["input", starts.name, ends.name, axes.name],
                [f"merge_column_{index}"],
                name=f"merge_column_node_{index}",
            )
        )

        for node in graph.node:
            node.input[:] = [
                f"merge_column_{index}" if value == name else value for value in node.input
            ]

    old_nodes = list(graph.node)
    del graph.node[:]
    graph.node.extend(column_nodes)
    graph.node.extend(old_nodes)
    graph.initializer.extend(initializers)

    remaining_inputs = [
        value for value in graph.input if value.name not in feature_input_names
    ]
    del graph.input[:]
    graph.input.extend(remaining_inputs)
    graph.input.extend(
        [
            helper.make_tensor_value_info(
                "input", TensorProto.FLOAT, [None, INPUT_FEATURE_COUNT]
            )
        ]
    )

    try:
        onnx.checker.check_model(onnx_model)
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(f"Penggabungan input ONNX tidak valid.\nDetail: {exc}") from exc
    return onnx_model


def load_keras_model(model_path: Path):
    """Muat model Keras; terima juga arsip .keras yang diberi ekstensi .zip."""
    import shutil
    import tempfile

    import tensorflow as tf

    load_path = model_path
    temporary = None
    if model_path.suffix.lower() not in {".keras", ".h5"}:
        temporary = tempfile.NamedTemporaryFile(suffix=".keras", delete=False)
        temporary.close()
        shutil.copyfile(model_path, temporary.name)
        load_path = Path(temporary.name)

    try:
        return tf.keras.models.load_model(str(load_path), compile=False)
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(
            "Model .keras tidak dapat dimuat. Gunakan versi TensorFlow yang "
            f"sesuai dengan artifact penelitian.\nDetail: {exc}"
        ) from exc
    finally:
        if temporary is not None:
            Path(temporary.name).unlink(missing_ok=True)


def convert_model(model_path: Path, opset: int):
    """Ekspor model Keras ke ONNX lewat SavedModel.

    Keras 3 (dipakai riset) tidak dapat ditelusuri langsung oleh tf2onnx, jadi
    model diekspor ke SavedModel lebih dulu lalu dikonversi dari signature
    serving-nya.
    """
    import tempfile

    import tensorflow as tf
    from tf2onnx import tf_loader
    from tf2onnx.convert import _convert_common

    model = load_keras_model(model_path)

    input_dim = _last_dimension(getattr(model, "input_shape", None))
    if input_dim is not None and input_dim != TRANSFORMED_FEATURE_COUNT:
        raise SystemExit(
            f"Model menerima {input_dim} fitur, seharusnya {TRANSFORMED_FEATURE_COUNT}."
        )

    try:
        with tempfile.TemporaryDirectory() as workspace:
            saved_model = Path(workspace) / "saved_model"
            if hasattr(model, "export"):
                model.export(str(saved_model))
            else:
                tf.saved_model.save(model, str(saved_model))

            graph_def, inputs, outputs, tables, renames = tf_loader.from_saved_model(
                str(saved_model),
                None,
                None,
                return_initialized_tables=True,
                return_tensors_to_rename=True,
            )
            onnx_model, _ = _convert_common(
                graph_def,
                name=str(model_path),
                opset=opset,
                input_names=inputs,
                output_names=outputs,
                initialized_tables=tables,
                tensors_to_rename=renames,
            )
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(f"Model gagal dikonversi ke ONNX.\nDetail: {exc}") from exc

    return model, onnx_model


def _last_dimension(shape: Any) -> int | None:
    if isinstance(shape, list) and shape:
        shape = shape[0]
    if isinstance(shape, tuple) and shape and isinstance(shape[-1], int):
        return shape[-1]
    return None


def run_onnx(onnx_model, feed: Any):
    import onnxruntime as ort

    session = ort.InferenceSession(
        onnx_model.SerializeToString(),
        providers=["CPUExecutionProvider"],
    )
    input_name = session.get_inputs()[0].name
    return session.run(None, {input_name: feed})[0]


def to_dense(value: Any, np) -> Any:
    if hasattr(value, "toarray"):
        value = value.toarray()
    return np.asarray(value, dtype="float64")


def extract_probabilities(raw_output: Any, np) -> tuple[float, float]:
    output = np.asarray(raw_output, dtype="float64").reshape(-1)
    if output.size == 1:
        value = float(output[0])
        probability_1 = value if 0.0 <= value <= 1.0 else 1 / (
            1 + math.exp(-max(min(value, 60.0), -60.0))
        )
    elif output.size == 2:
        first, second = float(output[0]), float(output[1])
        if 0.0 <= first <= 1.0 and 0.0 <= second <= 1.0 and abs(first + second - 1) < 1e-4:
            probability_1 = second
        else:
            maximum = max(first, second)
            exp_first = math.exp(first - maximum)
            exp_second = math.exp(second - maximum)
            probability_1 = exp_second / (exp_first + exp_second)
    else:
        raise SystemExit("Bentuk keluaran model tidak didukung.")
    probability_1 = max(0.0, min(1.0, probability_1))
    return 1.0 - probability_1, probability_1


def validate(
    preprocessor,
    keras_model,
    preprocessor_onnx,
    model_onnx,
    opset: int,
) -> dict[str, Any]:
    import numpy as np
    import pandas as pd

    sample = apply_category_mapping(VALIDATION_SAMPLE)
    row = np.asarray([ordered_row(sample)], dtype=np.float32)

    expected = to_dense(preprocessor.transform(pd.DataFrame(row, columns=list(FEATURE_ORDER))), np)
    if expected.ndim == 1:
        expected = expected.reshape(1, -1)
    expected32 = expected.astype("float32")

    actual = to_dense(run_onnx(preprocessor_onnx, row), np)
    if actual.ndim == 1:
        actual = actual.reshape(1, -1)
    if actual.shape != (1, TRANSFORMED_FEATURE_COUNT):
        raise SystemExit(
            "Preprocessor ONNX menghasilkan bentuk "
            f"{actual.shape}, seharusnya (1, {TRANSFORMED_FEATURE_COUNT})."
        )

    preprocessor_diff = float(np.max(np.abs(actual - expected)))
    if preprocessor_diff > 1e-5:
        raise SystemExit(
            f"Preprocessor ONNX menyimpang dari sklearn (maks {preprocessor_diff:.3g})."
        )

    keras_output = keras_model(expected32, training=False)
    keras_output = keras_output.numpy() if hasattr(keras_output, "numpy") else keras_output
    keras_probabilities = extract_probabilities(keras_output, np)

    onnx_output = run_onnx(model_onnx, expected32)
    onnx_probabilities = extract_probabilities(onnx_output, np)

    probability_diff = abs(keras_probabilities[1] - onnx_probabilities[1])
    if probability_diff > 1e-5:
        raise SystemExit(
            f"Model ONNX menyimpang dari Keras (selisih P(1) {probability_diff:.3g})."
        )

    return {
        "sample": dict(VALIDATION_SAMPLE),
        "transformed_shape": list(actual.shape),
        "preprocessor_max_abs_diff": preprocessor_diff,
        "model_probability_abs_diff": probability_diff,
        "probability_class_1": onnx_probabilities[1],
        "probability_class_0": onnx_probabilities[0],
        "opset": opset,
    }


def model_architecture(model) -> str:
    dimensions = [TRANSFORMED_FEATURE_COUNT]
    for layer in getattr(model, "layers", []):
        units = getattr(layer, "units", None)
        if units is not None:
            dimensions.append(int(units))
    return "-".join(str(value) for value in dimensions)


SOURCE_NAME = re.compile(
    r"model_(?P<experiment>E\d+)_(?P<architecture>A\d+)_lr(?P<lr>[\d.]+)_bs(?P<batch>\d+)"
)


def describe_model(source: str) -> str:
    match = SOURCE_NAME.search(source)
    if not match:
        return source
    return (
        f"{match['experiment']} · {match['architecture']} · "
        f"lr {match['lr']} · batch {match['batch']}"
    )


def parse_id_path(raw: str, flag: str) -> tuple[str, Path]:
    model_id, separator, value = raw.partition("=")
    if not separator:
        raise SystemExit(f"Format --{flag} harus ID=path, mis. --{flag} e9=model.keras")
    model_id = model_id.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", model_id):
        raise SystemExit(
            f"ID model '{model_id}' tidak valid (huruf kecil, angka, '-' atau '_')."
        )
    path = Path(value.strip())
    if not path.is_file():
        raise SystemExit(f"Berkas tidak ditemukan: {path}")
    return model_id, path


def load_test_data(x_path: Path, y_path: Path):
    import numpy as np

    try:
        features = np.load(x_path).astype("float32")
        labels = np.load(y_path).astype("int64").reshape(-1)
    except Exception as exc:  # noqa: BLE001
        raise SystemExit(f"Data uji tidak dapat dimuat: {exc}") from exc

    if features.ndim != 2 or features.shape[1] != TRANSFORMED_FEATURE_COUNT:
        raise SystemExit(
            "Data uji harus sudah ditransformasi preprocessor: "
            f"(N, {TRANSFORMED_FEATURE_COUNT}), ditemukan {features.shape}."
        )
    if len(features) != len(labels):
        raise SystemExit("Jumlah baris data uji dan label tidak sama.")
    return features, labels


def compute_metrics(keras_model, features, labels, np) -> dict[str, Any]:
    from sklearn.metrics import (
        accuracy_score,
        f1_score,
        precision_score,
        recall_score,
        roc_auc_score,
    )

    probabilities = np.asarray(keras_model(features, training=False)).reshape(-1)
    predictions = (probabilities >= THRESHOLD).astype(int)
    return {
        "n": int(len(labels)),
        "positive": int(labels.sum()),
        "accuracy": float(accuracy_score(labels, predictions)),
        "precision_class_1": float(precision_score(labels, predictions, zero_division=0)),
        "recall_class_1": float(recall_score(labels, predictions, zero_division=0)),
        "f1_class_1": float(f1_score(labels, predictions)),
        "roc_auc": float(roc_auc_score(labels, probabilities)),
    }


def write_meta(
    outdir: Path,
    preprocessor_path: Path,
    preprocessor_onnx_path: Path,
    models: list[dict[str, Any]],
    default_model: str,
    validation: dict[str, Any],
) -> dict[str, Any]:
    meta = {
        "format": "kreditguard-onnx-v2",
        "version": "bpnn-onnx-v2",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "runtime": "onnxruntime-web",
        "input_features": INPUT_FEATURE_COUNT,
        "transformed_features": TRANSFORMED_FEATURE_COUNT,
        "threshold": THRESHOLD,
        "feature_order": list(FEATURE_ORDER),
        "amount_fields": list(AMOUNT_FIELDS),
        "education_remap": {str(key): value for key, value in EDUCATION_REMAP.items()},
        "marriage_remap": {str(key): value for key, value in MARRIAGE_REMAP.items()},
        "default_model": default_model,
        "preprocessor": {
            "file": preprocessor_onnx_path.name,
            "bytes": preprocessor_onnx_path.stat().st_size,
            "sha256": sha256_file(preprocessor_onnx_path),
            "source": preprocessor_path.name,
        },
        "models": models,
        "validation": {
            "sample": dict(VALIDATION_SAMPLE),
            "transformed_shape": validation.get("transformed_shape"),
            "opset": validation.get("opset"),
        },
    }
    (outdir / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return meta


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--preprocessor", required=True, type=Path, help="preprocessor.joblib")
    parser.add_argument(
        "--model",
        action="append",
        required=True,
        metavar="ID=PATH",
        help="Model .keras dengan ID, boleh diulang (mis. e9=model_E9.keras)",
    )
    parser.add_argument(
        "--loss",
        action="append",
        default=[],
        metavar="ID=PATH",
        help="Grafik loss PNG untuk ID model, boleh diulang",
    )
    parser.add_argument("--test-x", type=Path, help="Matriks uji 29 fitur (.npy)")
    parser.add_argument("--test-y", type=Path, help="Label uji (.npy)")
    parser.add_argument(
        "--outdir",
        type=Path,
        default=Path("frontend/assets/model"),
        help="Direktori output (default: frontend/assets/model)",
    )
    parser.add_argument("--opset", type=int, default=17, help="ONNX opset (default: 17)")
    args = parser.parse_args()

    if not args.preprocessor.is_file():
        raise SystemExit(f"Berkas tidak ditemukan: {args.preprocessor}")
    if (args.test_x is None) != (args.test_y is None):
        raise SystemExit("--test-x dan --test-y harus dipakai bersama.")

    model_specs: list[tuple[str, Path]] = []
    seen_ids: set[str] = set()
    for raw in args.model:
        model_id, path = parse_id_path(raw, "model")
        if model_id in seen_ids:
            raise SystemExit(f"ID model duplikat: {model_id}")
        seen_ids.add(model_id)
        model_specs.append((model_id, path))

    loss_specs: dict[str, Path] = {}
    for raw in args.loss:
        model_id, path = parse_id_path(raw, "loss")
        if model_id not in seen_ids:
            raise SystemExit(f"--loss {model_id} tidak memiliki model yang cocok.")
        loss_specs[model_id] = path

    test_data = None
    if args.test_x is not None:
        test_data = load_test_data(args.test_x, args.test_y)

    outdir: Path = args.outdir
    outdir.mkdir(parents=True, exist_ok=True)

    print(f"[1/4] Memuat preprocessor {args.preprocessor}")
    preprocessor = load_preprocessor(args.preprocessor)

    print(f"[2/4] Mengonversi preprocessor ke ONNX (opset {args.opset})")
    preprocessor_onnx = convert_preprocessor(preprocessor, args.opset)
    preprocessor_onnx_path = outdir / "preprocessor.onnx"
    preprocessor_onnx_path.write_bytes(preprocessor_onnx.SerializeToString())

    entries: list[dict[str, Any]] = []
    reference_validation: dict[str, Any] | None = None

    print(f"[3/4] Mengonversi {len(model_specs)} model ke ONNX")
    for index, (model_id, model_path) in enumerate(model_specs, start=1):
        print(f"      {index}/{len(model_specs)} {model_id}: {model_path.name}")
        keras_model, model_onnx = convert_model(model_path, args.opset)
        validation = validate(
            preprocessor, keras_model, preprocessor_onnx, model_onnx, args.opset
        )
        if reference_validation is None:
            reference_validation = validation

        print(
            "        preprocessor max|Δ| = "
            f"{validation['preprocessor_max_abs_diff']:.3g}, "
            f"model |ΔP(1)| = {validation['model_probability_abs_diff']:.3g}, "
            f"P(1) sampel = {validation['probability_class_1']:.6f}"
        )

        onnx_path = outdir / f"model_{model_id}.onnx"
        onnx_path.write_bytes(model_onnx.SerializeToString())

        entry: dict[str, Any] = {
            "id": model_id,
            "label": describe_model(model_path.name),
            "file": onnx_path.name,
            "bytes": onnx_path.stat().st_size,
            "sha256": sha256_file(onnx_path),
            "source": model_path.name,
            "architecture": model_architecture(keras_model),
            "params": int(keras_model.count_params()),
            "loss_chart": None,
            "metrics": None,
            "validation": {
                "probability_class_1": validation["probability_class_1"],
                "probability_class_0": validation["probability_class_0"],
                "max_abs_diff": validation["model_probability_abs_diff"],
            },
        }

        if test_data is not None:
            import numpy as np

            metrics = compute_metrics(keras_model, test_data[0], test_data[1], np)
            entry["metrics"] = metrics
            print(
                f"        uji {metrics['n']} baris: acc {metrics['accuracy']:.4f}, "
                f"F1 {metrics['f1_class_1']:.4f}, AUC {metrics['roc_auc']:.4f}"
            )

        entries.append(entry)

    for model_id, loss_path in loss_specs.items():
        loss_dir = outdir / "loss"
        loss_dir.mkdir(parents=True, exist_ok=True)
        target = loss_dir / loss_path.name
        target.write_bytes(loss_path.read_bytes())
        for entry in entries:
            if entry["id"] == model_id:
                entry["loss_chart"] = f"loss/{target.name}"

    scored = [entry for entry in entries if entry["metrics"]]
    if scored:
        default_entry = max(scored, key=lambda entry: entry["metrics"]["f1_class_1"])
    else:
        default_entry = entries[0]
    default_model = default_entry["id"]

    print("[4/4] Menulis meta.json")
    meta = write_meta(
        outdir,
        args.preprocessor,
        preprocessor_onnx_path,
        entries,
        default_model,
        reference_validation or {},
    )

    print("\nSelesai:")
    print(f"  {preprocessor_onnx_path}  ({preprocessor_onnx_path.stat().st_size:,} byte)")
    for entry in entries:
        path = outdir / entry["file"]
        print(f"  {path}  ({path.stat().st_size:,} byte)")
    print(f"  {outdir / 'meta.json'}")
    print(
        f"\nKontrak: {meta['input_features']} input -> "
        f"{meta['transformed_features']} fitur, threshold {meta['threshold']}, "
        f"default model {meta['default_model']}."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
