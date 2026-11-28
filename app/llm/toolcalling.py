"""Strategies that obtain at most one tool call per step from the model."""

import json
import re
from typing import Any, Protocol

from app.config import Settings
from app.ids import new_id
from app.llm.client import ChatMessage, LLMClient, LLMError, LLMResponse, ToolCall, ToolSpec

RAW_CALL_MARKER = re.compile(r"function call(?:<\|role_sep\|>)?")
_CODE_FENCE = re.compile(r"```[A-Za-z]*")
# The model's own shorthand for a call, seen on the real gateway:
#   toolget_schedule{"arguments": {"period": "today"}}
_PSEUDO_CALL = re.compile(r"^\s*(?:assistant)?\s*tool\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?=\{)")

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


_NULL_SCHEMA = {"type": "null"}


def compact_schema(node: Any) -> Any:
    """Drop what a small model does not need from a pydantic JSON Schema.

    Schema titles and defaults go (the model once echoed a title as its reply), and
    `anyOf [X, null]` becomes plain `X`: an optional argument is simply left out.
    """
    if isinstance(node, list):
        return [compact_schema(item) for item in node]
    if not isinstance(node, dict):
        return node
    compact: dict[str, Any] = {}
    for key, value in node.items():
        if key in ("title", "default"):
            continue
        if key == "properties" and isinstance(value, dict):
            # Keys here are argument names (one of them is really called "title").
            compact[key] = {name: compact_schema(schema) for name, schema in value.items()}
        else:
            compact[key] = compact_schema(value)
    options = compact.get("anyOf")
    if isinstance(options, list) and len(options) == 2 and _NULL_SCHEMA in options:
        only = next(option for option in options if option != _NULL_SCHEMA)
        del compact["anyOf"]
        compact = {**only, **compact}
    return compact


def _catalogue(tools: list[ToolSpec]) -> str:
    lines = ["Доступные инструменты:"]
    for spec in tools:
        parameters = json.dumps(compact_schema(spec.parameters), ensure_ascii=False)
        lines.append(f"- {spec.name}: {spec.description}")
        lines.append(f"  Параметры (JSON Schema): {parameters}")
    return "\n".join(lines) + "\n\n" + JSON_PROTOCOL


def response_schema(tools: list[ToolSpec]) -> dict[str, Any]:
    """A strict `response_format` that admits one tool call or the final answer.

    The contest gateway accepts an `anyOf` root (probed). Tool schemas must be flat:
    a `$defs`/`$ref` inside `arguments` would not resolve from the root of this document.
    """
    branches: list[dict[str, Any]] = [
        {
            "type": "object",
            "properties": {
                "tool": {"type": "string", "enum": [spec.name]},
                "arguments": compact_schema(spec.parameters),
            },
            "required": ["tool", "arguments"],
            "additionalProperties": False,
        }
        for spec in tools
    ]
    branches.append(
        {
            "type": "object",
            "properties": {"final": {"type": "string"}},
            "required": ["final"],
            "additionalProperties": False,
        }
    )
    return {
        "type": "json_schema",
        "json_schema": {"name": "agent_step", "strict": True, "schema": {"anyOf": branches}},
    }


def _call_as_json(call: ToolCall) -> str:
    return json.dumps({"tool": call.name, "arguments": call.arguments}, ensure_ascii=False)


def _parse_pseudo_call(reply: str, tool_names: frozenset[str]) -> LLMResponse | None:
    """Accept the model's shorthand `tool<name>{...}` when `<name>` is a real tool."""
    match = _PSEUDO_CALL.match(reply)
    if match is None or match.group(1) not in tool_names:
        return None
    try:
        # Decode exactly the object that follows the name: scanning further would pick up
        # an inner fragment of a reply cut off by `max_tokens`.
        obj, _ = json.JSONDecoder().raw_decode(reply, match.end())
    except ValueError:
        return None
    if not isinstance(obj, dict):
        return None
    arguments = obj["arguments"] if set(obj) == {"arguments"} else obj
    if not isinstance(arguments, dict):
        return None
    call = ToolCall(id=new_id("call"), name=match.group(1), arguments=arguments)
    return LLMResponse(tool_calls=[call])


class JsonToolCalling:
    """Asks the model for one JSON object per reply; sends no `tools` to the gateway.

    With `constrained=True` the gateway is also given a strict JSON Schema of the reply,
    so the first answer already has a valid shape and the repair round is rarely needed.
    """

    def __init__(self, *, constrained: bool = False) -> None:
        self._constrained = constrained

    def step(
        self, llm: LLMClient, messages: list[ChatMessage], tools: list[ToolSpec]
    ) -> LLMResponse:
        prompt = self._rewrite(messages, tools)
        response_format = response_schema(tools) if self._constrained else None
        names = frozenset(spec.name for spec in tools)
        reply = llm.complete(prompt, tools=None, response_format=response_format).content or ""
        parsed = self._parse(reply, names)
        if parsed is not None:
            return parsed
        repair = [
            *prompt,
            ChatMessage(role="assistant", content=reply),
            ChatMessage(role="user", content=REPAIR_PROMPT),
        ]
        second = llm.complete(repair, tools=None, response_format=response_format)
        parsed = self._parse(second.content or "", names)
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
    def _parse(reply: str, tool_names: frozenset[str] = frozenset()) -> LLMResponse | None:
        """Parse a reply; None means a JSON attempt that is broken or of the wrong shape."""
        # The shorthand is the more specific rule: it is anchored at the start of the reply
        # and names an offered tool, so an argument called "name" or "final" cannot be
        # mistaken for the protocol's own keys.
        shorthand = _parse_pseudo_call(reply, tool_names)
        if shorthand is not None:
            return shorthand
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
    return JsonToolCalling(constrained=settings.llm_json_schema)
