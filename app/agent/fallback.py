"""A model client that answers with a stand-in while the gateway is unreachable."""

import logging
import time
from collections.abc import Callable
from typing import Any

from app.llm.client import ChatMessage, LLMClient, LLMError, LLMResponse, ToolSpec

logger = logging.getLogger("app.agent")

# Gateway failures the stand-in answers for; a bad reply is the model's, not the transport's.
FALLBACK_CODES = frozenset({"timeout", "rate_limited", "unavailable", "not_configured"})
COOL_DOWN_SECONDS = 60.0


class FallbackLLM:
    """Asks `primary` first and `secondary` when the primary is unreachable.

    After a failure the primary is skipped for `COOL_DOWN_SECONDS`, so a turn waits for one
    gateway timeout at most rather than one per request.
    """

    def __init__(
        self,
        primary: LLMClient,
        secondary: LLMClient,
        *,
        timer: Callable[[], float] = time.monotonic,
    ) -> None:
        self._primary = primary
        self._secondary = secondary
        self._timer = timer
        self._skip_until: float | None = None

    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse:
        kwargs: dict[str, Any] = {
            "tools": tools,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "response_format": response_format,
        }
        if self._skip_until is None or self._timer() >= self._skip_until:
            try:
                return self._primary.complete(messages, **kwargs)
            except LLMError as exc:
                if exc.code not in FALLBACK_CODES:
                    raise
                self._skip_until = self._timer() + COOL_DOWN_SECONDS
                logger.warning("llm fallback to the offline stand-in: code=%s", exc.code)
        return self._secondary.complete(messages, **kwargs)
