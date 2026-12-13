"""Supabase PostgreSQL persistence through PostgREST.

The service role key never leaves the backend. Tables are protected by RLS and
no anon policies, so the browser cannot read prediction history directly.
"""

from __future__ import annotations

import json
import logging
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from ..config import Settings

logger = logging.getLogger(__name__)

TABLE = "credit_risk_predictions"
HISTORY_FIELDS = (
    "id,predicted_at,prediction,probability_class_0,probability_class_1,"
    "limit_bal_idr,age,sex,exchange_rate_idr_per_twd"
)


class DatabaseError(RuntimeError):
    pass


class DatabaseNotConfigured(DatabaseError):
    pass


class PredictionRepository:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @property
    def configured(self) -> bool:
        return self.settings.storage_configured

    def _request(
        self,
        method: str,
        *,
        params: dict[str, str] | None = None,
        payload: Any = None,
        extra_headers: dict[str, str] | None = None,
    ) -> tuple[dict[str, str], bytes]:
        if not self.configured:
            raise DatabaseNotConfigured("Database Supabase belum dikonfigurasi.")

        url = f"{self.settings.supabase_rest_url}/{TABLE}"
        if params:
            url = f"{url}?{urlencode(params)}"

        headers = {
            "apikey": self.settings.supabase_service_key,
            "Authorization": f"Bearer {self.settings.supabase_service_key}",
            "Accept": "application/json",
            "User-Agent": "KreditGuard/1.0",
        }
        if payload is not None:
            headers["Content-Type"] = "application/json"
        if extra_headers:
            headers.update(extra_headers)

        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        request = Request(url, data=data, headers=headers, method=method)
        try:
            with urlopen(request, timeout=20) as response:
                body = response.read()
                response_headers = {key.lower(): value for key, value in response.headers.items()}
                return response_headers, body
        except HTTPError as exc:
            body = exc.read(500).decode("utf-8", errors="replace")
            logger.error("PostgREST HTTP %s: %s", exc.code, body)
            raise DatabaseError(
                f"Supabase database menolak permintaan (HTTP {exc.code})."
            ) from exc
        except (URLError, TimeoutError) as exc:
            raise DatabaseError("Supabase database tidak dapat dihubungi.") from exc

    @staticmethod
    def _decode(body: bytes) -> Any:
        if not body:
            return None
        try:
            return json.loads(body.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise DatabaseError("Respons database tidak valid.") from exc

    @staticmethod
    def _count_from_headers(headers: dict[str, str]) -> int:
        content_range = headers.get("content-range", "")
        if "/" in content_range:
            try:
                return int(content_range.rsplit("/", 1)[1])
            except ValueError:
                pass
        return 0

    def insert_prediction(self, payload: dict[str, Any]) -> dict[str, Any]:
        headers, body = self._request(
            "POST",
            payload=payload,
            extra_headers={"Prefer": "return=representation"},
        )
        rows = self._decode(body)
        if not isinstance(rows, list) or not rows:
            raise DatabaseError("Database tidak mengembalikan baris prediksi.")
        return rows[0]

    def count(self, prediction: int | None = None) -> int:
        params = {"select": "id", "limit": "1"}
        if prediction is not None:
            params["prediction"] = f"eq.{prediction}"
        headers, _ = self._request(
            "GET",
            params=params,
            extra_headers={"Prefer": "count=exact"},
        )
        return self._count_from_headers(headers)

    def recent(self, limit: int = 10) -> list[dict[str, Any]]:
        headers, body = self._request(
            "GET",
            params={
                "select": HISTORY_FIELDS,
                "order": "predicted_at.desc",
                "limit": str(limit),
            },
        )
        del headers
        rows = self._decode(body)
        return [_normalize_history_row(row) for row in rows] if isinstance(rows, list) else []

    def history(self, limit: int, offset: int) -> tuple[list[dict[str, Any]], int]:
        headers, body = self._request(
            "GET",
            params={
                "select": HISTORY_FIELDS,
                "order": "predicted_at.desc",
                "limit": str(limit),
                "offset": str(offset),
            },
            extra_headers={"Prefer": "count=exact"},
        )
        total = self._count_from_headers(headers)
        rows = self._decode(body)
        items = [_normalize_history_row(row) for row in rows] if isinstance(rows, list) else []
        return items, total


def _normalize_history_row(row: Any) -> dict[str, Any]:
    if not isinstance(row, dict):
        return {}
    normalized: dict[str, Any] = {
        "id": row.get("id"),
        "predicted_at": row.get("predicted_at"),
        "prediction": int(row["prediction"]) if row.get("prediction") is not None else None,
        "probability_class_0": _as_float(row.get("probability_class_0")),
        "probability_class_1": _as_float(row.get("probability_class_1")),
        "limit_bal_idr": _as_float(row.get("limit_bal_idr")),
        "age": int(row["age"]) if row.get("age") is not None else None,
        "sex": int(row["sex"]) if row.get("sex") is not None else None,
        "exchange_rate_idr_per_twd": _as_float(row.get("exchange_rate_idr_per_twd")),
    }
    return normalized


def _as_float(value: Any) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None
