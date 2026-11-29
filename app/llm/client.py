"""Chat model client for the OpenAI-compatible gateway, plus a scripted test double."""

import json
import logging
import time
from collections.abc import Callable, Sequence
from typing import Any, Literal, Protocol

import openai
from pydantic import BaseModel

from app.config import Settings
from app.ids import new_id


class ToolCall(BaseModel):
    id: str
    name: str
    arguments: dict[str, Any]


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = ""
    tool_calls: list[ToolCall] = []  # assistant only
    tool_call_id: str | None = None  # tool only
    name: str | None = None  # tool only: tool name


class ToolSpec(BaseModel):
    name: str
    description: str
    parameters: dict[str, Any]  # JSON Schema of an object


class LLMResponse(BaseModel):
    content: str | None = None
    tool_calls: list[ToolCall] = []
    truncated: bool = False  # the reply was cut off by `max_tokens`
    offline: bool = False  # written by the offline stand-in, not by the model


# `needs_model`: the offline stand-in cannot write this text from the request alone.
LLMErrorCode = Literal[
    "timeout", "rate_limited", "unavailable", "bad_response", "not_configured", "needs_model"
]


class LLMError(Exception):
    """A gateway failure reduced to a code; never carries upstream text or secrets."""

    def __init__(self, code: LLMErrorCode) -> None:
        super().__init__(code)
        self.code: LLMErrorCode = code


class LLMClient(Protocol):
    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse: ...


MAX_RETRY_WAIT_SECONDS = 10.0
logger = logging.getLogger("app.llm")


def _retryable_code(exc: openai.APIError) -> LLMErrorCode | None:
    if isinstance(exc, openai.APITimeoutError):
        return "timeout"
    if isinstance(exc, openai.RateLimitError):
        return "rate_limited"
    if isinstance(exc, openai.APIConnectionError | openai.InternalServerError):
        return "unavailable"
    return None


def _retry_after_seconds(exc: openai.APIError) -> float:
    response = getattr(exc, "response", None)
    if response is None:
        return 0.0
    try:
        return float(response.headers.get("retry-after", 0))
    except (TypeError, ValueError):
        return 0.0


def _to_wire(message: ChatMessage) -> dict[str, Any]:
    if message.role == "tool":
        return {"role": "tool", "tool_call_id": message.tool_call_id, "content": message.content}
    wire: dict[str, Any] = {"role": message.role, "content": message.content}
    if message.role == "assistant" and message.tool_calls:
        wire["content"] = message.content or None
        wire["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {
                    "name": call.name,
                    "arguments": json.dumps(call.arguments, ensure_ascii=False),
                },
            }
            for call in message.tool_calls
        ]
    return wire


def _tool_to_wire(spec: ToolSpec) -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": spec.name,
            "description": spec.description,
            "parameters": spec.parameters,
        },
    }


def _parse_completion(completion: Any) -> LLMResponse:
    if not completion.choices:
        raise LLMError("bad_response")
    choice = completion.choices[0]
    message = choice.message
    calls: list[ToolCall] = []
    for raw in message.tool_calls or []:
        try:
            arguments = json.loads(raw.function.arguments)
        except (TypeError, ValueError):
            raise LLMError("bad_response") from None
        if not isinstance(arguments, dict):
            raise LLMError("bad_response")
        calls.append(
            ToolCall(id=raw.id or new_id("call"), name=raw.function.name, arguments=arguments)
        )
    return LLMResponse(
        content=message.content, tool_calls=calls, truncated=choice.finish_reason == "length"
    )


class GatewayLLM:
    """Calls the OpenAI-compatible gateway with bounded retries and backoff."""

    def __init__(
        self,
        settings: Settings,
        *,
        client: Any | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._model = settings.gigachat_model
        self._base_url = settings.gigachat_base_url
        self._configured = settings.gigachat_api_key is not None
        self._max_retries = settings.llm_max_retries
        self._max_tokens = settings.llm_max_tokens
        self._sleep = sleep
        if client is None and self._configured:
            client = openai.OpenAI(
                base_url=settings.gigachat_base_url,
                api_key=settings.gigachat_api_key.get_secret_value(),
                timeout=settings.llm_timeout_seconds,
                max_retries=0,
            )
        self._client = client

    def __repr__(self) -> str:
        return f"GatewayLLM(model={self._model!r}, base_url={self._base_url!r})"

    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse:
        if not self._configured or self._client is None:
            raise LLMError("not_configured")
        kwargs: dict[str, Any] = {
            "model": self._model,
            "messages": [_to_wire(m) for m in messages],
            "max_tokens": self._max_tokens if max_tokens is None else max_tokens,
            "temperature": temperature,
        }
        if tools:
            kwargs["tools"] = [_tool_to_wire(t) for t in tools]
        if response_format is not None:
            kwargs["response_format"] = response_format
        return _parse_completion(self._create_with_retries(kwargs))

    def _create_with_retries(self, kwargs: dict[str, Any]) -> Any:
        retry = 0
        while True:
            try:
                return self._client.chat.completions.create(**kwargs)
            except openai.APIError as exc:
                code = _retryable_code(exc)
                # Class name and status only: the message or body may echo the request.
                logger.warning(
                    "llm attempt %d failed: %s status=%s",
                    retry + 1,
                    type(exc).__name__,
                    getattr(exc, "status_code", None),
                )
                if code is None or retry >= self._max_retries:
                    final = code or "unavailable"
                    logger.error("llm request failed: code=%s attempts=%d", final, retry + 1)
                    raise LLMError(final) from None
                retry += 1
                wait = max(float(2 ** (retry - 1)), _retry_after_seconds(exc))
                self._sleep(min(MAX_RETRY_WAIT_SECONDS, wait))


ScriptItem = (
    LLMResponse | Exception | Callable[[list[ChatMessage], list[ToolSpec] | None], LLMResponse]
)


class ScriptedLLM:
    """Deterministic LLM double: replays a script and records every call."""

    ScriptItem = ScriptItem

    def __init__(self, script: Sequence[ScriptItem]) -> None:
        self._script = list(script)
        self.calls: list[tuple[list[ChatMessage], list[ToolSpec] | None]] = []
        self.response_formats: list[dict[str, Any] | None] = []

    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse:
        self.calls.append((list(messages), list(tools) if tools is not None else None))
        self.response_formats.append(response_format)
        if not self._script:
            raise AssertionError("script exhausted")
        item = self._script.pop(0)
        if isinstance(item, LLMResponse):
            return item
        if isinstance(item, Exception):
            raise item
        return item(messages, tools)
