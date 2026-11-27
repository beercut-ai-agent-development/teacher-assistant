"""Strategies that obtain at most one tool call per step from the model."""

import json
import re
from typing import Any, Protocol

from app.config import Settings
from app.ids import new_id
from app.llm.client import ChatMessage, LLMClient, LLMError, LLMResponse, ToolCall, ToolSpec

RAW_CALL_MARKER = re.compile(r"function call(?:<\|role_sep\|>)?")
_CODE_FENCE = re.compile(r"```[A-Za-z]*")

JSON_PROTOCOL = (
    "Протокол ответа: верни ровно один JSON-объект без текста вокруг.\n"
    'Вызов инструмента: {"tool": "<name>", "arguments": {...}}\n'
    'Окончательный ответ пользователю: {"final": "<text>"}'
)

REPAIR_PROMPT = (
    'Ответ не соответствует формату. Верни один JSON-объект: {"tool": …, "arguments": {…}} '
    'или {"final": "…"}.'
)


class ToolCallingStrategy(Protocol):
    def step(
        self, llm: LLMClient, messages: list[ChatMessage], tools: list[ToolSpec]
    ) -> LLMResponse: ...


def _first_json_object(text: str, start: int = 0) -> dict[str, Any] | None:
    """Return the first balanced JSON object in `text` at or after `start`."""
    decoder = json.JSONDecoder()
    index = text.find("{", start)
    while index != -1:
        try:
            value, _ = decoder.raw_decode(text, index)
        except ValueError:
            value = None
        if isinstance(value, dict):
            return value
        index = text.find("{", index + 1)
    return None


def _looks_like_json(text: str) -> bool:
    """A reply that tried to be the JSON protocol, e.g. an object cut off by `max_tokens`."""
    stripped = _CODE_FENCE.sub("", text).strip()
    return stripped.startswith("{") or '"tool"' in text or '"arguments"' in text


def _parse_raw_call(content: str) -> ToolCall | None:
    marker = RAW_CALL_MARKER.search(content)
    if marker is None:
        return None
    obj = _first_json_object(content, marker.end())
    if obj is None:
        return None
    name, arguments = obj.get("name"), obj.get("arguments")
    if not isinstance(name, str) or not isinstance(arguments, dict):
        return None
    return ToolCall(id=new_id("call"), name=name, arguments=arguments)


class NativeToolCalling:
    """Uses the gateway's `tools` parameter, with a fallback for raw call text."""

    def step(
        self, llm: LLMClient, messages: list[ChatMessage], tools: list[ToolSpec]
    ) -> LLMResponse:
        response = llm.complete(messages, tools=tools)
        if response.tool_calls:
            return LLMResponse(content=response.content, tool_calls=response.tool_calls[:1])
        call = _parse_raw_call(response.content or "")
        if call is not None:
            return LLMResponse(content=None, tool_calls=[call])
        return response


def _catalogue(tools: list[ToolSpec]) -> str:
    lines = ["Доступные инструменты:"]
    for spec in tools:
        lines.append(f"- {spec.name}: {spec.description}")
        lines.append(
            f"  Параметры (JSON Schema): {json.dumps(spec.parameters, ensure_ascii=False)}"
        )
    return "\n".join(lines) + "\n\n" + JSON_PROTOCOL


def _call_as_json(call: ToolCall) -> str:
    return json.dumps({"tool": call.name, "arguments": call.arguments}, ensure_ascii=False)


class JsonToolCalling:
    """Asks the model for one JSON object per reply; sends no `tools` to the gateway."""

    def step(
        self, llm: LLMClient, messages: list[ChatMessage], tools: list[ToolSpec]
    ) -> LLMResponse:
        prompt = self._rewrite(messages, tools)
        reply = llm.complete(prompt, tools=None).content or ""
        parsed = self._parse(reply)
        if parsed is not None:
            return parsed
        repair = [
            *prompt,
            ChatMessage(role="assistant", content=reply),
            ChatMessage(role="user", content=REPAIR_PROMPT),
        ]
        parsed = self._parse(llm.complete(repair, tools=None).content or "")
        if parsed is None:
            raise LLMError("bad_response")
        return parsed

    @staticmethod
    def _rewrite(messages: list[ChatMessage], tools: list[ToolSpec]) -> list[ChatMessage]:
        catalogue = _catalogue(tools)
        names_by_call_id: dict[str, str] = {}
        rewritten: list[ChatMessage] = []
        has_system = False
        for message in messages:
            if message.role == "system" and not has_system:
                has_system = True
                content = f"{message.content}\n\n{catalogue}" if message.content else catalogue
                rewritten.append(ChatMessage(role="system", content=content))
            elif message.role == "assistant" and message.tool_calls:
                for call in message.tool_calls:
                    names_by_call_id[call.id] = call.name
                content = _call_as_json(message.tool_calls[0])
                rewritten.append(ChatMessage(role="assistant", content=content))
            elif message.role == "tool":
                name = message.name or names_by_call_id.get(message.tool_call_id or "", "")
                content = f"Результат инструмента {name}:\n{message.content}"
                rewritten.append(ChatMessage(role="user", content=content))
            else:
                rewritten.append(message)
        if not has_system:
            rewritten.insert(0, ChatMessage(role="system", content=catalogue))
        return rewritten

    @staticmethod
    def _parse(reply: str) -> LLMResponse | None:
        """Parse a reply; None means a JSON attempt that is broken or of the wrong shape."""
        obj = _first_json_object(reply)
        if obj is None:
            return None if _looks_like_json(reply) else LLMResponse(content=reply.strip())
        tool = obj.get("tool", obj.get("name"))
        arguments = obj.get("arguments", {})
        if isinstance(tool, str) and tool and isinstance(arguments, dict):
            return LLMResponse(
                tool_calls=[ToolCall(id=new_id("call"), name=tool, arguments=arguments)]
            )
        final = obj.get("final")
        if tool is None and isinstance(final, str):
            return LLMResponse(content=final)
        return None


def make_strategy(settings: Settings) -> ToolCallingStrategy:
    if settings.llm_tool_mode == "native":
        return NativeToolCalling()
    return JsonToolCalling()
