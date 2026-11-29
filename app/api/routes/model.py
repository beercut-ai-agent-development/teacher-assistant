"""The model gateway's quota, for the clients' status bar."""

import logging
import math
import time
from collections.abc import Callable
from typing import Any

import httpx
from fastapi import APIRouter, Request

from app.api.deps import TeacherId
from app.api.schemas import ModelUsageResponse
from app.config import Settings

router = APIRouter()
logger = logging.getLogger("app.api")

CACHE_SECONDS = 30.0
TIMEOUT_SECONDS = 5.0
# Gateway field -> response field.
_FIELDS = {
    "used": "used",
    "remaining": "remaining",
    "tokens": "tokens",
    "remainingTokens": "remaining_tokens",
}

Fetch = Callable[[str, str], Any]


def fetch_usage(base_url: str, api_key: str) -> Any:
    response = httpx.get(
        f"{base_url.rstrip('/')}/usage",
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    return response.json()


def _number(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    # The gateway's JSON may carry NaN or Infinity, which no client can parse.
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


class ModelUsage:
    """The gateway's `GET /usage`, cached per app; a failure gives null numbers, never an error.

    With `llm_offline` on the gateway is not asked: the numbers are null.
    """

    def __init__(self, settings: Settings, fetch: Fetch = fetch_usage) -> None:
        self._settings = settings
        self.fetch = fetch
        self._cached: ModelUsageResponse | None = None
        self._cached_at = 0.0

    def get(self) -> ModelUsageResponse:
        now = time.monotonic()
        if self._cached is None or now - self._cached_at >= CACHE_SECONDS:
            self._cached = self._load()
            self._cached_at = now
        return self._cached

    def _load(self) -> ModelUsageResponse:
        key = self._settings.gigachat_api_key
        numbers: dict[str, int | float | None] = dict.fromkeys(_FIELDS.values())
        # Offline mode never reaches the network, not even for the quota.
        if key is not None and not self._settings.llm_offline:
            try:
                payload = self.fetch(self._settings.gigachat_base_url, key.get_secret_value())
                if isinstance(payload, dict):
                    numbers = {out: _number(payload.get(src)) for src, out in _FIELDS.items()}
            except Exception as exc:
                # Only the class name: the key and the response never reach the log.
                logger.warning("model usage unavailable: %s", type(exc).__name__)
        return ModelUsageResponse(
            configured=key is not None, offline=self._settings.llm_offline, **numbers
        )


@router.get("/model/usage")
def model_usage(request: Request, teacher_id: TeacherId) -> ModelUsageResponse:
    return request.app.state.model_usage.get()
