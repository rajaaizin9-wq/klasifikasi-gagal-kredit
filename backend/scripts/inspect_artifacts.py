"""Diagnostic tool for the original research artifacts.

Usage (from the backend directory, after installing requirements):

    python scripts/inspect_artifacts.py --model ../best_model.keras \
        --preprocessor ../preprocessor.joblib

It does NOT retrain or modify anything. It only checks that the files match the
23-feature / 29-transformed-feature contract used by this application.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import joblib  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import tensorflow as tf  # noqa: E402

from app.features import (  # noqa: E402
    FEATURE_ORDER,
    TRANSFORMED_FEATURE_COUNT,
    VALIDATION_SAMPLE,
    apply_category_mapping,
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="best_model.keras")
    parser.add_argument("--preprocessor", default="preprocessor.joblib")
    args = parser.parse_args()

    preprocessor = joblib.load(args.preprocessor)
    print(f"Preprocessor : {type(preprocessor).__name__}")
    names = getattr(preprocessor, "feature_names_in_", None)
    if names is not None:
        print(f"Feature names: {list(names)}")
        print(
            "Urutan cocok : "
            f"{tuple(str(name) for name in names) == FEATURE_ORDER}"
        )
    else:
        print("Feature names: tidak tersedia pada preprocessor.")

    sample_values = apply_category_mapping(VALIDATION_SAMPLE)
    sample = pd.DataFrame(
        [[sample_values[name] for name in FEATURE_ORDER]],
        columns=list(FEATURE_ORDER),
    )
    transformed = preprocessor.transform(sample)
    if hasattr(transformed, "toarray"):
        transformed = transformed.toarray()
    transformed = np.asarray(transformed)
    print(f"Hasil transform: {transformed.shape}")
    print(
        f"Target {TRANSFORMED_FEATURE_COUNT} fitur: "
        f"{transformed.shape == (1, TRANSFORMED_FEATURE_COUNT)}"
    )

    model = tf.keras.models.load_model(args.model, compile=False)
    print(f"Model input  : {getattr(model, 'input_shape', None)}")
    print(f"Model output : {getattr(model, 'output_shape', None)}")
    model.summary()
    prediction = model(transformed.astype("float32"), training=False)
    print(f"Contoh output: {np.asarray(prediction).reshape(-1).tolist()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
