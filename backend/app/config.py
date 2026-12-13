"""Central, dependency-light application configuration."""

from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _env_int(name: str, default: int) -> int:
    raw = _env(name, str(default))
    try:
        return int(raw)
    except ValueError as exc:
        raise RuntimeError(f"Environment variable {name} harus berupa angka.") from exc


def _env_float(name: str, default: float) -> float:
    raw = _env(name, str(default))
    try:
        return float(raw)
    except ValueError as exc:
        raise RuntimeError(f"Environment variable {name} harus berupa angka.") from exc


def _env_list(name: str, default: str = "") -> tuple[str, ...]:
    raw = _env(name, default)
    return tuple(item.strip().rstrip("/") for item in raw.split(",") if item.strip())


@dataclass(frozen=True)
class Settings:
    app_name: str
    app_version: str
    environment: str
    log_level: str

    supabase_url: str
    supabase_service_key: str
    storage_bucket: str
    model_object: str
    preprocessor_object: str
    model_sha256: str
    preprocessor_sha256: str
    model_cache_dir: Path
    model_version: str

    exchange_rate_api_url: str
    fx_cache_ttl_seconds: int
    fx_max_age_hours: int
    fx_timeout_seconds: int

    cors_origins: tuple[str, ...]
    tf_num_threads: int

    @property
    def storage_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_service_key)

    @property
    def supabase_rest_url(self) -> str:
        return f"{self.supabase_url}/rest/v1"

    @property
    def supabase_storage_url(self) -> str:
        return f"{self.supabase_url}/storage/v1/object"

    @property
    def fx_max_age_seconds(self) -> int:
        return self.fx_max_age_hours * 3600

    @classmethod
    def from_env(cls) -> "Settings":
        cache_dir_raw = _env("MODEL_CACHE_DIR")
        cache_dir = (
            Path(cache_dir_raw).expanduser()
            if cache_dir_raw
            else Path(tempfile.gettempdir()) / "kreditguard-model-cache"
        )

        return cls(
            app_name="KreditGuard API",
            app_version=_env("APP_VERSION", "1.0.0"),
            environment=_env("ENVIRONMENT", "production"),
            log_level=_env("LOG_LEVEL", "INFO").upper(),
            supabase_url=_env("SUPABASE_URL").rstrip("/"),
            supabase_service_key=_env("SUPABASE_SERVICE_ROLE_KEY"),
            storage_bucket=_env("SUPABASE_STORAGE_BUCKET", "model-bpnn"),
            model_object=_env("MODEL_OBJECT", "best_model.keras"),
            preprocessor_object=_env("PREPROCESSOR_OBJECT", "preprocessor.joblib"),
            model_sha256=_env("MODEL_SHA256").lower(),
            preprocessor_sha256=_env("PREPROCESSOR_SHA256").lower(),
            model_cache_dir=cache_dir,
            model_version=_env("MODEL_VERSION", "bpnn-credit-default-v1"),
            exchange_rate_api_url=_env(
                "EXCHANGE_RATE_API_URL",
                "https://open.er-api.com/v6/latest/TWD",
            ),
            fx_cache_ttl_seconds=max(60, _env_int("FX_CACHE_TTL_SECONDS", 3600)),
            fx_max_age_hours=max(1, _env_int("FX_MAX_AGE_HOURS", 48)),
            fx_timeout_seconds=max(2, _env_int("FX_TIMEOUT_SECONDS", 10)),
            cors_origins=_env_list(
                "CORS_ORIGINS",
                "http://localhost:5500,http://127.0.0.1:5500,http://localhost:3000",
            ),
            tf_num_threads=max(1, _env_int("TF_NUM_THREADS", 1)),
        )

    def public_config_warnings(self) -> list[str]:
        warnings: list[str] = []
        if not self.supabase_url:
            warnings.append("SUPABASE_URL belum diatur.")
        if not self.supabase_service_key:
            warnings.append("SUPABASE_SERVICE_ROLE_KEY belum diatur.")
        if not self.storage_bucket:
            warnings.append("SUPABASE_STORAGE_BUCKET belum diatur.")
        return warnings
