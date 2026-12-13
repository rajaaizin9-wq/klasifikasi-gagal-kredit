from __future__ import annotations

from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.currency import build_model_values, convert_amounts, convert_idr_to_twd
from app.features import (
    AMOUNT_FIELDS,
    EDUCATION_CATEGORIES,
    EDUCATION_REMAP,
    FEATURE_ORDER,
    INPUT_FEATURE_COUNT,
    MARRIAGE_CATEGORIES,
    MARRIAGE_REMAP,
    SEX_CATEGORIES,
    TRANSFORMED_FEATURE_COUNT,
    apply_category_mapping,
)
from app.schemas import PredictionInput


def valid_payload() -> dict[str, int]:
    return {
        "LIMIT_BAL": 5_000_000,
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
        "BILL_AMT1": 1_000_000,
        "BILL_AMT2": -50_000,
        "BILL_AMT3": 900_000,
        "BILL_AMT4": 850_000,
        "BILL_AMT5": 800_000,
        "BILL_AMT6": 750_000,
        "PAY_AMT1": 300_000,
        "PAY_AMT2": 0,
        "PAY_AMT3": 0,
        "PAY_AMT4": 0,
        "PAY_AMT5": 0,
        "PAY_AMT6": 0,
    }


def test_contract_has_23_unique_features() -> None:
    assert INPUT_FEATURE_COUNT == 23
    assert len(set(FEATURE_ORDER)) == 23
    assert set(AMOUNT_FIELDS) <= set(FEATURE_ORDER)


def test_currency_conversion_rounds_to_two_decimals() -> None:
    assert convert_idr_to_twd(1_000_000, 500.0) == Decimal("2000.00")
    assert convert_idr_to_twd(-50_000, 500.0) == Decimal("-100.00")


def test_no_double_conversion_and_negative_pay_is_preserved() -> None:
    values = valid_payload()
    converted = convert_amounts(values, 500.0)
    model_values = build_model_values(values, converted)
    assert model_values["LIMIT_BAL"] == 10_000.0
    assert model_values["BILL_AMT1"] == 2_000.0
    assert model_values["BILL_AMT2"] == -100.0
    assert model_values["PAY_0"] == -1
    assert model_values["PAY_2"] == 0


def test_target_column_is_rejected() -> None:
    payload = valid_payload()
    payload["default"] = 1
    with pytest.raises(ValidationError):
        PredictionInput(**payload)


def test_negative_bill_is_allowed_but_negative_payment_is_not() -> None:
    payload = valid_payload()
    parsed = PredictionInput(**payload)
    assert parsed.BILL_AMT2 == -50_000

    payload["PAY_AMT1"] = -1
    with pytest.raises(ValidationError):
        PredictionInput(**payload)


def test_transformed_feature_count_is_29() -> None:
    # One-hot columns: SEX 2 + EDUCATION 4 + MARRIAGE 3.
    # Scaled numerics: LIMIT_BAL + AGE + 6 bills + 6 payments.
    # Raw numeric PAY columns: PAY_0, PAY_2..PAY_6.
    one_hot = len(SEX_CATEGORIES) + len(EDUCATION_CATEGORIES) + len(MARRIAGE_CATEGORIES)
    scaled = 1 + 1 + 6 + 6
    raw_pay = 6
    assert (len(SEX_CATEGORIES), len(EDUCATION_CATEGORIES), len(MARRIAGE_CATEGORIES)) == (
        2,
        4,
        3,
    )
    assert one_hot + scaled + raw_pay == TRANSFORMED_FEATURE_COUNT == 29


def test_education_undocumented_codes_map_to_others() -> None:
    for raw in (0, 5, 6):
        assert EDUCATION_REMAP[raw] == 4
        mapped = apply_category_mapping({"EDUCATION": raw, "MARRIAGE": 2})
        assert mapped["EDUCATION"] == 4


def test_marriage_zero_maps_to_others() -> None:
    assert MARRIAGE_REMAP[0] == 3
    mapped = apply_category_mapping({"EDUCATION": 2, "MARRIAGE": 0})
    assert mapped["MARRIAGE"] == 3


def test_valid_categories_pass_through_unchanged() -> None:
    for education in EDUCATION_CATEGORIES:
        for marriage in MARRIAGE_CATEGORIES:
            mapped = apply_category_mapping(
                {"EDUCATION": education, "MARRIAGE": marriage}
            )
            assert mapped["EDUCATION"] == education
            assert mapped["MARRIAGE"] == marriage


def test_category_mapping_does_not_mutate_input() -> None:
    original = {"EDUCATION": 0, "MARRIAGE": 0}
    mapped = apply_category_mapping(original)
    assert original == {"EDUCATION": 0, "MARRIAGE": 0}
    assert mapped == {"EDUCATION": 4, "MARRIAGE": 3}
