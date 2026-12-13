"""Validated, cached TWD -> IDR exchange-rate provider.

The API is fetched lazily and shared by every request. A prediction is never
allowed to use an expired rate or an arbitrary hard-coded fallback.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from ..config import Settings

logger = logging.getLogger(__name__)


class ExchangeRateError(RuntimeError):
    """Raised when no valid, fresh TWD/IDR quote is available."""


@dataclass(frozen=True)
class ExchangeRate:
    idr_per_twd: float
    updated_at: datetime
    fetched_at: datetime
    source: str
    provider: str

    def as_dict(self) -> dict[str, object]:
        return {
            "base": "TWD",
            "quote": "IDR",
            "idr_per_twd": self.idr_per_twd,
            "updated_at": self.updated_at.isoformat(),
            "fetched_at": self.fetched_at.isoformat(),
            "source": self.source,
            "provider": self.provider,
        }


class ExchangeRateService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._cached: ExchangeRate | None = None
        self._lock = asyncio.Lock()
        self._last_error: str | None = None

    @property
    def last_error(self) -> str | None:
        return self._last_error

    def snapshot(self) -> dict[str, object] | None:
        if self._cached is None:
            return None
        data = self._cached.as_dict()
        data["age_seconds"] = int(
            (datetime.now(UTC) - self._cached.updated_at).total_seconds()
        )
        data["cache_ttl_seconds"] = self.settings.fx_cache_ttl_seconds
        data["max_age_hours"] = self.settings.fx_max_age_hours
        return data

    def _is_fresh(self, rate: ExchangeRate, now: datetime) -> bool:
        fetched_age = (now - rate.fetched_at).total_seconds()
        rate_age = (now - rate.updated_at).total_seconds()
        return (
            0 <= fetched_age <= self.settings.fx_cache_ttl_seconds
            and 0 <= rate_age <= self.settings.fx_max_age_seconds
        )

    def _fetch_sync(self) -> ExchangeRate:
        request = Request(
            self.settings.exchange_rate_api_url,
            headers={
                "Accept": "application/json",
                "User-Agent": "KreditGuard/1.0 (exchange-rate client)",
            },
        )
        try:
            with urlopen(request, timeout=self.settings.fx_timeout_seconds) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except HTTPError as exc:
            raise ExchangeRateError(
                f"Layanan kurs menolak permintaan (HTTP {exc.code})."
            ) from exc
        except (URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise ExchangeRateError("Layanan kurs tidak dapat dihubungi.") from exc

        if not isinstance(payload, dict):
            raise ExchangeRateError("Respons layanan kurs tidak valid.")
        if payload.get("result") not in (None, "success"):
            raise ExchangeRateError("Layanan kurs mengembalikan status gagal.")

        rates = payload.get("rates")
        rate_value = rates.get("IDR") if isinstance(rates, dict) else None
        try:
            idr_per_twd = float(rate_value)
        except (TypeError, ValueError) as exc:
            raise ExchangeRateError("Kurs IDR tidak tersedia pada respons.") from exc
        if not math.isfinite(idr_per_twd) or idr_per_twd <= 0:
            raise ExchangeRateError("Nilai kurs IDR tidak valid.")

        updated_at = _parse_updated_at(payload)
        now = datetime.now(UTC)
        if updated_at > now + timedelta(minutes=10):
            raise ExchangeRateError("Waktu pembaruan kurs berada di masa depan.")
        rate_age = (now - updated_at).total_seconds()
        if rate_age > self.settings.fx_max_age_seconds:
            raise ExchangeRateError(
                "Kurs dari penyedia sudah kedaluwarsa; prediksi dihentikan."
            )

        provider = urlparse(self.settings.exchange_rate_api_url).netloc or "exchange-rate-api"
        return ExchangeRate(
            idr_per_twd=idr_per_twd,
            updated_at=updated_at,
            fetched_at=now,
            source=self.settings.exchange_rate_api_url,
            provider=provider,
        )

    async def get_rate(self) -> ExchangeRate:
        async with self._lock:
            now = datetime.now(UTC)
            if self._cached is not None and self._is_fresh(self._cached, now):
                return self._cached

            try:
                fetched = await asyncio.to_thread(self._fetch_sync)
            except ExchangeRateError as exc:
                self._last_error = str(exc)
                logger.warning("Kurs tidak tersedia: %s", exc)
                # Sengaja tidak memakai kurs kedaluwarsa sebagai fallback.
                raise

            self._cached = fetched
            self._last_error = None
            logger.info(
                "Kurs TWD/IDR diperbarui: %.4f (provider update %s).",
                fetched.idr_per_twd,
                fetched.updated_at.isoformat(),
            )
            return fetched


def _parse_updated_at(payload: dict[str, object]) -> datetime:
    unix_value = payload.get("time_last_update_unix")
    if isinstance(unix_value, (int, float)) and unix_value > 0:
        return datetime.fromtimestamp(float(unix_value), tz=UTC)

    utc_value = payload.get("time_last_update_utc")
    if isinstance(utc_value, str) and utc_value:
        try:
            parsed = parsedate_to_datetime(utc_value)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=UTC)
            return parsed.astimezone(UTC)
        except (TypeError, ValueError):
            pass
    raise ExchangeRateError("Waktu pembaruan kurs tidak tersedia.")
