"""FastAPI application for credit-card default risk prediction."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .app_meta import DESCRIPTION, TITLE
from .config import Settings
from .currency import build_model_values, convert_amounts
from .features import INPUT_FEATURE_COUNT, THRESHOLD, TRANSFORMED_FEATURE_COUNT
from .schemas import (
    ExchangeRateInfo,
    HealthResponse,
    ModelInfo,
    PredictionInput,
    PredictionPersistence,
    PredictionResponse,
)
from .services.exchange_rate import ExchangeRateError, ExchangeRateService
from .services.model_manager import ModelManager, ModelNotReadyError
from .services.predictions import (
    DatabaseError,
    DatabaseNotConfigured,
    PredictionRepository,
)
from .services.storage import ArtifactStore

settings = Settings.from_env()
logging.basicConfig(
    level=getattr(logging, settings.log_level, logging.INFO),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
for noisy_logger in ("tensorflow", "absl", "h5py"):
    logging.getLogger(noisy_logger).setLevel(logging.WARNING)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    artifacts = ArtifactStore(settings)
    manager = ModelManager(settings, artifacts)
    exchange = ExchangeRateService(settings)
    repository = PredictionRepository(settings)

    app.state.settings = settings
    app.state.artifacts = artifacts
    app.state.model_manager = manager
    app.state.exchange = exchange
    app.state.repository = repository

    warnings = settings.public_config_warnings()
    if warnings:
        logger.warning("Konfigurasi belum lengkap: %s", " ".join(warnings))
    manager.start()
    logger.info("API siap menerima request; model dimuat di background.")
    yield


app = FastAPI(
    title=TITLE,
    description=DESCRIPTION,
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
    max_age=86400,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api") or request.url.path == "/health":
        response.headers["Cache-Control"] = "no-store"
    return response


def _manager(request: Request) -> ModelManager:
    return request.app.state.model_manager


def _exchange(request: Request) -> ExchangeRateService:
    return request.app.state.exchange


def _repository(request: Request) -> PredictionRepository:
    return request.app.state.repository


@app.get("/", include_in_schema=False)
async def root() -> dict[str, Any]:
    return {
        "name": TITLE,
        "version": settings.app_version,
        "docs": "/docs",
        "health": "/health",
        "prediction": "POST /api/predict",
    }


@app.get("/health", response_model=HealthResponse)
async def health(request: Request) -> HealthResponse:
    model_info = _manager(request).snapshot()
    ready = bool(model_info["ready"])
    state = str(model_info["state"])
    status = "ok" if ready else ("starting" if state in {"starting", "downloading", "loading"} else "degraded")
    return HealthResponse(
        status=status,
        ready=ready,
        model=model_info,
        storage_configured=settings.storage_configured,
        database_configured=_repository(request).configured,
        exchange_rate=_exchange(request).snapshot(),
        time=datetime.now(UTC).isoformat(),
    )


@app.get("/api/exchange-rate")
async def exchange_rate(request: Request) -> dict[str, Any]:
    rate = await _exchange(request).get_rate()
    data = rate.as_dict()
    data["cache_ttl_seconds"] = settings.fx_cache_ttl_seconds
    data["max_age_hours"] = settings.fx_max_age_hours
    return data


@app.post("/api/predict", response_model=PredictionResponse)
async def predict(payload: PredictionInput, request: Request) -> PredictionResponse:
    manager = _manager(request)
    if not manager.snapshot()["ready"]:
        raise HTTPException(
            status_code=503,
            detail=(
                "Model BPNN belum siap. Tunggu proses inisialisasi selesai lalu "
                "coba lagi."
            ),
        )

    # Satu-satunya konversi Rupiah -> TWD terjadi di backend ini.
    rate = await _exchange(request).get_rate()
    idr_values = payload.as_dict()
    twd_amounts = convert_amounts(idr_values, rate.idr_per_twd)
    model_values = build_model_values(idr_values, twd_amounts)

    try:
        probability_0, probability_1 = await asyncio.to_thread(
            manager.predict, model_values
        )
    except ModelNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    prediction = 1 if probability_1 >= THRESHOLD else 0
    predicted_at = datetime.now(UTC)
    twd_float = {field: float(value) for field, value in twd_amounts.items()}
    class_label = (
        "Mengalami Gagal Bayar"
        if prediction == 1
        else "Tidak Mengalami Gagal Bayar"
    )

    record = {
        "predicted_at": predicted_at.isoformat(),
        "limit_bal_idr": idr_values["LIMIT_BAL"],
        "sex": idr_values["SEX"],
        "education": idr_values["EDUCATION"],
        "marriage": idr_values["MARRIAGE"],
        "age": idr_values["AGE"],
        "pay_0": idr_values["PAY_0"],
        "pay_2": idr_values["PAY_2"],
        "pay_3": idr_values["PAY_3"],
        "pay_4": idr_values["PAY_4"],
        "pay_5": idr_values["PAY_5"],
        "pay_6": idr_values["PAY_6"],
        "bill_amt1_idr": idr_values["BILL_AMT1"],
        "bill_amt2_idr": idr_values["BILL_AMT2"],
        "bill_amt3_idr": idr_values["BILL_AMT3"],
        "bill_amt4_idr": idr_values["BILL_AMT4"],
        "bill_amt5_idr": idr_values["BILL_AMT5"],
        "bill_amt6_idr": idr_values["BILL_AMT6"],
        "pay_amt1_idr": idr_values["PAY_AMT1"],
        "pay_amt2_idr": idr_values["PAY_AMT2"],
        "pay_amt3_idr": idr_values["PAY_AMT3"],
        "pay_amt4_idr": idr_values["PAY_AMT4"],
        "pay_amt5_idr": idr_values["PAY_AMT5"],
        "pay_amt6_idr": idr_values["PAY_AMT6"],
        "input_idr": idr_values,
        "amounts_twd": twd_float,
        "exchange_rate_idr_per_twd": round(rate.idr_per_twd, 6),
        "exchange_rate_updated_at": rate.updated_at.isoformat(),
        "exchange_rate_fetched_at": rate.fetched_at.isoformat(),
        "exchange_rate_source": rate.source,
        "prediction": prediction,
        "probability_class_0": round(probability_0, 10),
        "probability_class_1": round(probability_1, 10),
        "threshold": THRESHOLD,
        "model_version": settings.model_version,
    }

    saved = False
    prediction_id: str | None = None
    warning: str | None = None
    repository = _repository(request)
    if repository.configured:
        try:
            saved_row = await asyncio.to_thread(repository.insert_prediction, record)
            prediction_id = str(saved_row.get("id")) if saved_row.get("id") else None
            saved = prediction_id is not None
            if not saved:
                warning = "Prediksi berhasil, tetapi ID riwayat tidak diterima dari database."
        except DatabaseError:
            logger.exception("Gagal menyimpan riwayat prediksi.")
            warning = (
                "Hasil prediksi berhasil dihitung, tetapi riwayat gagal disimpan "
                "ke database."
            )
    else:
        warning = (
            "Supabase database belum dikonfigurasi; hasil prediksi tidak disimpan "
            "ke riwayat."
        )

    model_info = manager.snapshot()
    return PredictionResponse(
        id=prediction_id,
        predicted_at=predicted_at.isoformat(),
        prediction=prediction,
        class_label=class_label,
        probability_class_0=probability_0,
        probability_class_1=probability_1,
        threshold=THRESHOLD,
        input={
            "currency": "IDR",
            "idr": idr_values,
            "twd": twd_float,
            "note": "Nominal pada input.idr adalah Rupiah asli; input.twd adalah hasil konversi server.",
        },
        converted_amounts_twd=twd_float,
        exchange_rate=ExchangeRateInfo(**rate.as_dict()),
        model=ModelInfo(
            name="best_model.keras",
            version=settings.model_version,
            runtime="TensorFlow / Keras",
            input_features=INPUT_FEATURE_COUNT,
            transformed_features=TRANSFORMED_FEATURE_COUNT,
            threshold=THRESHOLD,
            loaded_at=model_info.get("loaded_at"),
        ),
        persistence=PredictionPersistence(saved=saved, warning=warning),
    )


@app.get("/api/dashboard")
async def dashboard(request: Request) -> dict[str, Any]:
    repository = _repository(request)
    if not repository.configured:
        raise HTTPException(status_code=503, detail="Database Supabase belum dikonfigurasi.")

    try:
        total, class_0, class_1, recent = await asyncio.gather(
            asyncio.to_thread(repository.count),
            asyncio.to_thread(repository.count, 0),
            asyncio.to_thread(repository.count, 1),
            asyncio.to_thread(repository.recent, 8),
        )
    except DatabaseError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    model_info = _manager(request).snapshot()
    return {
        "total_predictions": total,
        "class_0": class_0,
        "class_1": class_1,
        "recent": recent,
        "model": model_info,
        "exchange_rate": _exchange(request).snapshot(),
        "generated_at": datetime.now(UTC).isoformat(),
    }


@app.get("/api/predictions")
async def prediction_history(
    request: Request,
    limit: int = Query(default=10, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    repository = _repository(request)
    if not repository.configured:
        raise HTTPException(status_code=503, detail="Database Supabase belum dikonfigurasi.")
    try:
        items, total = await asyncio.to_thread(repository.history, limit, offset)
    except DatabaseError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@app.exception_handler(ExchangeRateError)
async def exchange_rate_error_handler(request: Request, exc: ExchangeRateError):
    return JSONResponse(
        status_code=503,
        content={
            "detail": str(exc),
            "hint": "Prediksi dihentikan karena kurs TWD-IDR tidak valid atau kedaluwarsa.",
        },
    )


@app.exception_handler(ModelNotReadyError)
async def model_not_ready_handler(request: Request, exc: ModelNotReadyError):
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.exception_handler(DatabaseNotConfigured)
async def database_not_configured_handler(request: Request, exc: DatabaseNotConfigured):
    return JSONResponse(status_code=503, content={"detail": str(exc)})
