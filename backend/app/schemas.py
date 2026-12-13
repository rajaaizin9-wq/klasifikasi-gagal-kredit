"""Request/response contracts for the public API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

MAX_RUPIAH = 10_000_000_000_000_000


class PredictionInput(BaseModel):
    """23 fitur UCI dalam urutan kontrak; nominal tetap dalam Rupiah."""

    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "LIMIT_BAL": 5_000_000,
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
                "BILL_AMT1": 1_000_000,
                "BILL_AMT2": 950_000,
                "BILL_AMT3": 900_000,
                "BILL_AMT4": 850_000,
                "BILL_AMT5": 800_000,
                "BILL_AMT6": 750_000,
                "PAY_AMT1": 300_000,
                "PAY_AMT2": 300_000,
                "PAY_AMT3": 300_000,
                "PAY_AMT4": 300_000,
                "PAY_AMT5": 300_000,
                "PAY_AMT6": 300_000,
            }
        },
    )

    LIMIT_BAL: int = Field(..., ge=0, le=MAX_RUPIAH, description="Limit kredit (Rp)")
    SEX: Literal[1, 2] = Field(..., description="1 = laki-laki, 2 = perempuan")
    EDUCATION: int = Field(
        ...,
        ge=0,
        le=6,
        description="1 = pascasarjana, 2 = universitas, 3 = SMA, 4 = lainnya. "
        "Kode 0/5/6 otomatis dipetakan ke 4 oleh server.",
    )
    MARRIAGE: int = Field(
        ...,
        ge=0,
        le=3,
        description="1 = menikah, 2 = belum menikah, 3 = lainnya. "
        "Kode 0 otomatis dipetakan ke 3 oleh server.",
    )
    AGE: int = Field(..., ge=18, le=100)

    PAY_0: int = Field(..., ge=-2, le=9)
    PAY_2: int = Field(..., ge=-2, le=9)
    PAY_3: int = Field(..., ge=-2, le=9)
    PAY_4: int = Field(..., ge=-2, le=9)
    PAY_5: int = Field(..., ge=-2, le=9)
    PAY_6: int = Field(..., ge=-2, le=9)

    BILL_AMT1: int = Field(..., ge=-MAX_RUPIAH, le=MAX_RUPIAH)
    BILL_AMT2: int = Field(..., ge=-MAX_RUPIAH, le=MAX_RUPIAH)
    BILL_AMT3: int = Field(..., ge=-MAX_RUPIAH, le=MAX_RUPIAH)
    BILL_AMT4: int = Field(..., ge=-MAX_RUPIAH, le=MAX_RUPIAH)
    BILL_AMT5: int = Field(..., ge=-MAX_RUPIAH, le=MAX_RUPIAH)
    BILL_AMT6: int = Field(..., ge=-MAX_RUPIAH, le=MAX_RUPIAH)

    PAY_AMT1: int = Field(..., ge=0, le=MAX_RUPIAH)
    PAY_AMT2: int = Field(..., ge=0, le=MAX_RUPIAH)
    PAY_AMT3: int = Field(..., ge=0, le=MAX_RUPIAH)
    PAY_AMT4: int = Field(..., ge=0, le=MAX_RUPIAH)
    PAY_AMT5: int = Field(..., ge=0, le=MAX_RUPIAH)
    PAY_AMT6: int = Field(..., ge=0, le=MAX_RUPIAH)

    def as_dict(self) -> dict[str, int]:
        return self.model_dump()


class HistoryQuery(BaseModel):
    limit: int = Field(default=10, ge=1, le=50)
    offset: int = Field(default=0, ge=0)


class ModelInfo(BaseModel):
    name: str
    version: str
    runtime: str = "TensorFlow / Keras"
    input_features: int = 23
    transformed_features: int = 29
    threshold: float = 0.5
    loaded_at: str | None = None


class ExchangeRateInfo(BaseModel):
    base: Literal["TWD"] = "TWD"
    quote: Literal["IDR"] = "IDR"
    idr_per_twd: float
    updated_at: str
    fetched_at: str
    source: str
    provider: str


class PredictionPersistence(BaseModel):
    saved: bool
    warning: str | None = None


class PredictionResponse(BaseModel):
    id: str | None
    predicted_at: str
    prediction: Literal[0, 1]
    class_label: str
    probability_class_0: float
    probability_class_1: float
    threshold: float
    input: dict[str, Any]
    converted_amounts_twd: dict[str, float]
    exchange_rate: ExchangeRateInfo
    model: ModelInfo
    persistence: PredictionPersistence


class HealthResponse(BaseModel):
    status: str
    ready: bool
    model: dict[str, Any]
    storage_configured: bool
    database_configured: bool
    exchange_rate: dict[str, Any] | None = None
    time: str
