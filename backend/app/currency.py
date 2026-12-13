"""Single-source Rupiah-to-TWD conversion.

The frontend must never perform this conversion. Amounts arrive in IDR and are
converted exactly once here with the validated exchange-rate snapshot.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
from typing import Mapping

from .features import AMOUNT_FIELDS


class CurrencyConversionError(ValueError):
    pass


def convert_idr_to_twd(amount_idr: int, idr_per_twd: float) -> Decimal:
    try:
        rate = Decimal(str(idr_per_twd))
        amount = Decimal(int(amount_idr))
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise CurrencyConversionError("Nominal atau kurs tidak valid.") from exc

    if not rate.is_finite() or rate <= 0:
        raise CurrencyConversionError("Kurs TWD-IDR tidak valid.")

    converted = (amount / rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    # Hindari nilai "-0.00" untuk nominal negatif yang sangat kecil.
    return abs(converted) if converted == 0 else converted


def convert_amounts(values: Mapping[str, int], idr_per_twd: float) -> dict[str, Decimal]:
    return {
        field: convert_idr_to_twd(int(values[field]), idr_per_twd)
        for field in AMOUNT_FIELDS
    }


def build_model_values(
    values: Mapping[str, int], converted: Mapping[str, Decimal]
) -> dict[str, float | int]:
    """Replace only monetary columns with TWD; preserve negative PAY codes."""
    result: dict[str, float | int] = dict(values)
    for field in AMOUNT_FIELDS:
        result[field] = float(converted[field])
    return result
