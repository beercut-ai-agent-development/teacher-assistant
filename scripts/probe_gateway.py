"""Capability probes for the contest's GigaChat gateway.

Every probe is one request. The team's quota is small (see `GET /usage`), so run only
what you need:

    uv run python scripts/probe_gateway.py --list
    uv run python scripts/probe_gateway.py --only chat_basic,tools_native

The key is read from `.env` through `Settings` and is never printed.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections.abc import Callable
from typing import Any

import httpx
import openai

from app.agent.tools import build_registry
from app.config import Settings

KEY_PATTERN = re.compile(r"rk_[A-Za-z0-9_\-]+")
SYSTEM = (
    "Ты помощник преподавателя вуза. Сегодня 02.12.2026, среда. "
    "Если для ответа нужны данные, вызови подходящую функцию."
)
QUESTION = "Что у меня сегодня?"
JSON_INSTRUCTION = (
    "Ответь одним JSON-объектом без пояснений: "
    '{"tool": "get_schedule", "arguments": {"period": "today"}}'
)


_SECRETS: list[str] = []


def scrub(text: str) -> str:
    """Never let a key reach the terminal, even if a gateway echoes it back."""
    for secret in _SECRETS:
        text = text.replace(secret, "[ключ скрыт]")
    return KEY_PATTERN.sub("rk_[скрыт]", text)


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


def schedule_tool() -> dict[str, Any]:
    spec = next(s for s in build_registry().specs(publish_intent=False) if s.name == "get_schedule")
    return {
        "type": "function",
        "function": {
            "name": spec.name,
            "description": spec.description,
            "parameters": spec.parameters,
        },
    }


def summarise(completion: Any) -> dict[str, Any]:
    choice = completion.choices[0]
    message = choice.message
    calls = [
        {"name": call.function.name, "arguments": call.function.arguments}
        for call in (message.tool_calls or [])
    ]
    usage = completion.usage
    return {
        "model": completion.model,
        "finish_reason": choice.finish_reason,
        "content": message.content,
        "tool_calls": calls,
        "usage": {
            "prompt": getattr(usage, "prompt_tokens", None),
            "completion": getattr(usage, "completion_tokens", None),
        },
    }


def chat(client: openai.OpenAI, settings: Settings, **kwargs: Any) -> dict[str, Any]:
    try:
        completion = client.chat.completions.create(
            model=settings.gigachat_model, temperature=0.0, **kwargs
        )
    except openai.APIStatusError as exc:
        return {"error": type(exc).__name__, "status": exc.status_code, "body": exc.response.text}
    except openai.APIError as exc:
        return {"error": type(exc).__name__}
    return summarise(completion)


def user_messages(text: str = QUESTION) -> list[dict[str, str]]:
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": text}]


def probe_chat_basic(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    messages = [{"role": "user", "content": "Ответь одним словом: столица России?"}]
    return chat(client, settings, messages=messages, max_tokens=16)


def probe_tools_native(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    return chat(client, settings, messages=user_messages(), tools=[schedule_tool()], max_tokens=128)


def probe_tool_choice_required(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    return chat(
        client,
        settings,
        messages=user_messages(),
        tools=[schedule_tool()],
        tool_choice="required",
        max_tokens=128,
    )


def probe_json_object(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    return chat(
        client,
        settings,
        messages=user_messages(f"{QUESTION}\n{JSON_INSTRUCTION}"),
        response_format={"type": "json_object"},
        max_tokens=128,
    )


def probe_json_schema(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    schema = {
        "type": "object",
        "properties": {
            "tool": {"type": "string", "enum": ["get_schedule", "search_course"]},
            "arguments": {"type": "object"},
        },
        "required": ["tool", "arguments"],
        "additionalProperties": False,
    }
    return chat(
        client,
        settings,
        messages=user_messages(f"{QUESTION}\nВыбери инструмент и аргументы."),
        response_format={
            "type": "json_schema",
            "json_schema": {"name": "tool_call", "schema": schema, "strict": True},
        },
        max_tokens=128,
    )


def probe_json_plain(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    """No special parameters at all: does the model follow a JSON instruction by itself?"""
    return chat(
        client,
        settings,
        messages=user_messages(f"{QUESTION}\n{JSON_INSTRUCTION}"),
        max_tokens=128,
    )


FINAL_ANSWER_TOOL = {
    "type": "function",
    "function": {
        "name": "final_answer",
        "description": "Отправить преподавателю итоговый ответ, когда данных достаточно.",
        "parameters": {
            "type": "object",
            "properties": {"text": {"type": "string", "description": "Текст ответа"}},
            "required": ["text"],
        },
    },
}
SCHEDULE_RESULT = json.dumps(
    {
        "status": "ok",
        "data": {
            "lessons": [
                {
                    "date": "02.12.2026",
                    "time": "09:00–10:30",
                    "course": "Базы данных",
                    "group": "ИС-21",
                    "kind": "практика",
                    "topic": "SQL JOIN",
                    "room": "А-305",
                },
                {
                    "date": "02.12.2026",
                    "time": "11:00–12:30",
                    "course": "Анализ данных",
                    "group": "ПИ-22",
                    "kind": "практика",
                    "topic": "SQL JOIN",
                    "room": "Б-204",
                },
            ]
        },
    },
    ensure_ascii=False,
)


def probe_required_final(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    """Second step of a forced-tool turn: after a tool result, is `final_answer` called?"""
    messages = [
        *user_messages(),
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [
                {
                    "id": "call_1",
                    "type": "function",
                    "function": {"name": "get_schedule", "arguments": '{"period": "today"}'},
                }
            ],
        },
        {
            "role": "tool",
            "tool_call_id": "call_1",
            "name": "get_schedule",
            "content": SCHEDULE_RESULT,
        },
    ]
    return chat(
        client,
        settings,
        messages=messages,
        tools=[schedule_tool(), FINAL_ANSWER_TOOL],
        tool_choice="required",
        max_tokens=400,
    )


ANSWER_TOOL = {
    "type": "function",
    "function": {
        "name": "answer_without_data",
        "description": "Ответить без обращения к данным: приветствие или уточняющий вопрос.",
        "parameters": {
            "type": "object",
            "properties": {"text": {"type": "string"}},
            "required": ["text"],
        },
    },
}


def all_tools() -> list[dict[str, Any]]:
    tools = [
        {
            "type": "function",
            "function": {
                "name": spec.name,
                "description": spec.description,
                "parameters": compact_schema(spec.parameters),
            },
        }
        for spec in build_registry().specs(publish_intent=False)
    ]
    return [*tools, ANSWER_TOOL]


def probe_router_search(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    """Forced first step with the full tool set: is the search tool chosen for S2?"""
    return chat(
        client,
        settings,
        messages=user_messages("Что сдавать по JOIN?"),
        tools=all_tools(),
        tool_choice="required",
        max_tokens=200,
    )


def probe_router_schedule(client: openai.OpenAI, settings: Settings) -> dict[str, Any]:
    """Forced first step with the full tool set: is the schedule tool chosen for S1?"""
    return chat(
        client,
        settings,
        messages=user_messages(),
        tools=all_tools(),
        tool_choice="required",
        max_tokens=200,
    )


Probe = Callable[[openai.OpenAI, Settings], dict[str, Any]]
PROBES: dict[str, Probe] = {
    "chat_basic": probe_chat_basic,
    "tools_native": probe_tools_native,
    "tool_choice_required": probe_tool_choice_required,
    "json_object": probe_json_object,
    "json_schema": probe_json_schema,
    "json_plain": probe_json_plain,
    "required_final": probe_required_final,
    "router_search": probe_router_search,
    "router_schedule": probe_router_schedule,
}


def get_json(settings: Settings, path: str) -> dict[str, Any]:
    assert settings.gigachat_api_key is not None
    headers = {"Authorization": f"Bearer {settings.gigachat_api_key.get_secret_value()}"}
    response = httpx.get(f"{settings.gigachat_base_url}{path}", headers=headers, timeout=30)
    try:
        body = response.json()
    except ValueError:
        body = {"text": response.text[:300]}
    return {"status": response.status_code, "body": body}


def show(title: str, payload: dict[str, Any]) -> None:
    print(f"\n=== {title} ===")
    print(scrub(json.dumps(payload, ensure_ascii=False, indent=1))[:2500])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--list", action="store_true", help="list probe names and exit")
    parser.add_argument("--only", default="", help="comma-separated probe names to run")
    parser.add_argument("--models", action="store_true", help="also call GET /models")
    args = parser.parse_args()

    if args.list:
        print("\n".join(PROBES))
        return 0

    settings = Settings()
    if settings.gigachat_api_key is None:
        print("GIGACHAT_API_KEY не задан в .env", file=sys.stderr)
        return 2

    _SECRETS.append(settings.gigachat_api_key.get_secret_value())
    names = [name for name in args.only.split(",") if name]
    unknown = [name for name in names if name not in PROBES]
    if unknown or not names:
        print(f"Укажите пробы через --only. Доступны: {', '.join(PROBES)}", file=sys.stderr)
        return 2

    client = openai.OpenAI(
        base_url=settings.gigachat_base_url,
        api_key=settings.gigachat_api_key.get_secret_value(),
        timeout=settings.llm_timeout_seconds,
        max_retries=0,
    )
    show("usage before", get_json(settings, "/usage"))
    if args.models:
        show("models", get_json(settings, "/models"))
    for name in names:
        show(name, PROBES[name](client, settings))
    show("usage after", get_json(settings, "/usage"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
