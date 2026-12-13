"""Verify the new preprocessing contract.

The real research artifacts are not committed. This test builds an equivalent
pipeline (category remap -> One-Hot Encoding -> StandardScaler) to prove the
29-feature shape/order contract and that the category remapping is applied
before encoding. Runtime always uses the uploaded ``preprocessor.joblib`` and
never this test object, and never re-fits a scaler on user input.
"""

from __future__ import annotations

import pytest

np = pytest.importorskip("numpy")
pd = pytest.importorskip("pandas")
pytest.importorskip("sklearn")

from sklearn.compose import ColumnTransformer  # noqa: E402
from sklearn.preprocessing import OneHotEncoder, StandardScaler  # noqa: E402

from app.features import (  # noqa: E402
    FEATURE_ORDER,
    TRANSFORMED_FEATURE_COUNT,
    apply_category_mapping,
)

CATEGORICAL = ["SEX", "EDUCATION", "MARRIAGE"]
SCALED = [
    "LIMIT_BAL",
    "AGE",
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
]
RAW_PAY = ["PAY_0", "PAY_2", "PAY_3", "PAY_4", "PAY_5", "PAY_6"]


def build_pipeline() -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            (
                "cat",
                OneHotEncoder(handle_unknown="ignore", sparse_output=False),
                CATEGORICAL,
            ),
            ("num", StandardScaler(), SCALED),
        ],
        remainder="passthrough",
        verbose_feature_names_out=False,
    )


def training_frame(n: int = 300) -> "pd.DataFrame":
    rng = np.random.default_rng(2024)
    data = {
        "LIMIT_BAL": rng.integers(10_000, 1_000_000, n).astype(float),
        "SEX": rng.choice([1, 2], n),
        "EDUCATION": rng.choice([1, 2, 3, 4], n),
        "MARRIAGE": rng.choice([1, 2, 3], n),
        "AGE": rng.integers(21, 79, n),
        "PAY_0": rng.integers(-2, 9, n),
        "PAY_2": rng.integers(-2, 9, n),
        "PAY_3": rng.integers(-2, 9, n),
        "PAY_4": rng.integers(-2, 9, n),
        "PAY_5": rng.integers(-2, 9, n),
        "PAY_6": rng.integers(-2, 9, n),
        "BILL_AMT1": rng.integers(-50_000, 900_000, n).astype(float),
        "BILL_AMT2": rng.integers(-50_000, 900_000, n).astype(float),
        "BILL_AMT3": rng.integers(-50_000, 900_000, n).astype(float),
        "BILL_AMT4": rng.integers(-50_000, 900_000, n).astype(float),
        "BILL_AMT5": rng.integers(-50_000, 900_000, n).astype(float),
        "BILL_AMT6": rng.integers(-50_000, 900_000, n).astype(float),
        "PAY_AMT1": rng.integers(0, 500_000, n),
        "PAY_AMT2": rng.integers(0, 500_000, n),
        "PAY_AMT3": rng.integers(0, 500_000, n),
        "PAY_AMT4": rng.integers(0, 500_000, n),
        "PAY_AMT5": rng.integers(0, 500_000, n),
        "PAY_AMT6": rng.integers(0, 500_000, n),
    }
    return pd.DataFrame(data)[list(FEATURE_ORDER)]


def base_values() -> dict[str, float | int]:
    return {
        "LIMIT_BAL": 5_000_000.0,
        "SEX": 1,
        "EDUCATION": 2,
        "MARRIAGE": 2,
        "AGE": 35,
        "PAY_0": -1,
        "PAY_2": 0,
        "PAY_3": 1,
        "PAY_4": 2,
        "PAY_5": 3,
        "PAY_6": 4,
        "BILL_AMT1": 1_000_000.0,
        "BILL_AMT2": 950_000.0,
        "BILL_AMT3": 900_000.0,
        "BILL_AMT4": 850_000.0,
        "BILL_AMT5": 800_000.0,
        "BILL_AMT6": 750_000.0,
        "PAY_AMT1": 300_000.0,
        "PAY_AMT2": 300_000.0,
        "PAY_AMT3": 300_000.0,
        "PAY_AMT4": 300_000.0,
        "PAY_AMT5": 300_000.0,
        "PAY_AMT6": 300_000.0,
    }


@pytest.fixture(scope="module")
def pipeline() -> ColumnTransformer:
    fitted = build_pipeline()
    fitted.fit(training_frame())
    return fitted


def transform(pipeline: ColumnTransformer, values: dict) -> "np.ndarray":
    mapped = apply_category_mapping(values)
    frame = pd.DataFrame(
        [[mapped[name] for name in FEATURE_ORDER]], columns=list(FEATURE_ORDER)
    )
    return np.asarray(pipeline.transform(frame))


def test_pipeline_keeps_input_feature_order(pipeline: ColumnTransformer) -> None:
    assert tuple(pipeline.feature_names_in_) == FEATURE_ORDER


def test_transform_outputs_exactly_29_features(pipeline: ColumnTransformer) -> None:
    output = transform(pipeline, base_values())
    assert output.shape == (1, TRANSFORMED_FEATURE_COUNT) == (1, 29)
    assert np.isfinite(output).all()
    assert len(pipeline.get_feature_names_out()) == 29


def test_education_0_5_6_match_category_4(pipeline: ColumnTransformer) -> None:
    reference = transform(pipeline, {**base_values(), "EDUCATION": 4})
    for raw in (0, 5, 6):
        encoded = transform(pipeline, {**base_values(), "EDUCATION": raw})
        assert np.allclose(encoded, reference)


def test_marriage_0_matches_category_3(pipeline: ColumnTransformer) -> None:
    reference = transform(pipeline, {**base_values(), "MARRIAGE": 3})
    encoded = transform(pipeline, {**base_values(), "MARRIAGE": 0})
    assert np.allclose(encoded, reference)


def test_pay_codes_are_passthrough_and_keep_negatives(
    pipeline: ColumnTransformer,
) -> None:
    values = base_values()
    output = transform(pipeline, values)
    names = list(pipeline.get_feature_names_out())
    trailing = output[0, -len(RAW_PAY):]
    assert names[-len(RAW_PAY):] == RAW_PAY
    assert np.allclose(trailing, [values[name] for name in RAW_PAY])
    assert trailing[0] == -1  # PAY_0 negative code preserved, not scaled.
