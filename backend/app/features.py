"""Canonical feature contract for the credit-card default model.

The order in this module must never change: `preprocessor.joblib` was fitted
against this exact 23-column layout.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

FEATURE_ORDER: tuple[str, ...] = (
    # Informasi nasabah
    "LIMIT_BAL",
    "SEX",
    "EDUCATION",
    "MARRIAGE",
    "AGE",
    # Riwayat status pembayaran
    "PAY_0",
    "PAY_2",
    "PAY_3",
    "PAY_4",
    "PAY_5",
    "PAY_6",
    # Riwayat tagihan
    "BILL_AMT1",
    "BILL_AMT2",
    "BILL_AMT3",
    "BILL_AMT4",
    "BILL_AMT5",
    "BILL_AMT6",
    # Riwayat pembayaran
    "PAY_AMT1",
    "PAY_AMT2",
    "PAY_AMT3",
    "PAY_AMT4",
    "PAY_AMT5",
    "PAY_AMT6",
)

INPUT_FEATURE_COUNT = len(FEATURE_ORDER)
TRANSFORMED_FEATURE_COUNT = 29
THRESHOLD = 0.5

# The latest training pipeline remaps the undocumented codes before the
# encoder. The application must reproduce this step exactly; it is NOT part of
# the model and must never be re-fitted on user input.
EDUCATION_REMAP: dict[int, int] = {0: 4, 5: 4, 6: 4}
MARRIAGE_REMAP: dict[int, int] = {0: 3}

EDUCATION_CATEGORIES: tuple[int, ...] = (1, 2, 3, 4)
MARRIAGE_CATEGORIES: tuple[int, ...] = (1, 2, 3)
SEX_CATEGORIES: tuple[int, ...] = (1, 2)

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

BILL_FIELDS = frozenset(
    {"BILL_AMT1", "BILL_AMT2", "BILL_AMT3", "BILL_AMT4", "BILL_AMT5", "BILL_AMT6"}
)
NON_NEGATIVE_AMOUNT_FIELDS = tuple(
    field for field in AMOUNT_FIELDS if field not in BILL_FIELDS
)

FEATURE_LABELS: dict[str, str] = {
    "LIMIT_BAL": "Limit kredit",
    "SEX": "Jenis kelamin",
    "EDUCATION": "Pendidikan",
    "MARRIAGE": "Status pernikahan",
    "AGE": "Usia",
    "PAY_0": "Status bayar September",
    "PAY_2": "Status bayar Agustus",
    "PAY_3": "Status bayar Juli",
    "PAY_4": "Status bayar Juni",
    "PAY_5": "Status bayar Mei",
    "PAY_6": "Status bayar April",
    "BILL_AMT1": "Tagihan September",
    "BILL_AMT2": "Tagihan Agustus",
    "BILL_AMT3": "Tagihan Juli",
    "BILL_AMT4": "Tagihan Juni",
    "BILL_AMT5": "Tagihan Mei",
    "BILL_AMT6": "Tagihan April",
    "PAY_AMT1": "Pembayaran September",
    "PAY_AMT2": "Pembayaran Agustus",
    "PAY_AMT3": "Pembayaran Juli",
    "PAY_AMT4": "Pembayaran Juni",
    "PAY_AMT5": "Pembayaran Mei",
    "PAY_AMT6": "Pembayaran April",
}

# A valid, neutral row used only to verify that the preprocessor produces 29
# columns and that the model can be invoked at startup.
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


def assert_feature_contract(values: Mapping[str, Any]) -> None:
    """Raise a concise error when the model input contract is broken."""
    missing = [name for name in FEATURE_ORDER if name not in values]
    extra = [name for name in values if name not in FEATURE_ORDER]
    if missing or extra:
        details: list[str] = []
        if missing:
            details.append(f"hilang: {', '.join(missing)}")
        if extra:
            details.append(f"tidak dikenal: {', '.join(extra)}")
        raise ValueError("Kontrak fitur tidak valid (" + "; ".join(details) + ").")


def ordered_values(values: Mapping[str, Any]) -> list[Any]:
    """Return values in the exact training order, with no target column."""
    assert_feature_contract(values)
    return [values[name] for name in FEATURE_ORDER]


def apply_category_mapping(values: Mapping[str, Any]) -> dict[str, Any]:
    """Apply the dataset's pre-encoding category remap.

    This mirrors the training preprocessing exactly and is idempotent:
    EDUCATION 0/5/6 -> 4 and MARRIAGE 0 -> 3. Already valid categories are
    passed through unchanged. It must run *before* `preprocessor.transform()`
    (One-Hot Encoding + StandardScaler), never after.
    """
    mapped = dict(values)
    education = int(mapped["EDUCATION"])
    marriage = int(mapped["MARRIAGE"])
    mapped["EDUCATION"] = EDUCATION_REMAP.get(education, education)
    mapped["MARRIAGE"] = MARRIAGE_REMAP.get(marriage, marriage)
    return mapped
