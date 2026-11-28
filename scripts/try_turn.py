"""Run real chat turns against the gateway on a fresh copy of the demo set.

Each argument is one teacher message; they form one conversation:

    uv run python scripts/try_turn.py --mode json "Что у меня сегодня?"
    uv run python scripts/try_turn.py --mode native "Что сдавать по JOIN?" "Анализ данных"

Every model step is one request against the team's quota, so the script prints how many
requests and tokens the conversation cost. The key is read from `.env` and never printed.
"""

from __future__ import annotations

import argparse
import logging
import sys
import tempfile
from pathlib import Path
from typing import Any

import httpx

from app.agent.deps import build_deps
from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.clock import make_clock
from app.config import Settings
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo
from app.ids import new_id
from app.llm.client import ChatMessage, GatewayLLM, LLMClient, LLMError, LLMResponse, ToolSpec
from app.llm.toolcalling import make_strategy

STAND_NOW = "2026-12-02T08:00:00+09:00"
TEACHER_ID = "teacher-demo"


class RecordingLLM:
    """Passes calls through and keeps what the model answered, for the printout."""

    def __init__(self, inner: LLMClient, max_requests: int) -> None:
        self._inner = inner
        self._max_requests = max_requests
        self.steps: list[dict[str, Any]] = []

    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse:
        if len(self.steps) >= self._max_requests:
            # The team's quota is small: stop instead of letting a loop spend it.
            raise SystemExit(f"Остановлено: лимит {self._max_requests} запросов на запуск.")
        try:
            response = self._inner.complete(
                messages,
                tools=tools,
                max_tokens=max_tokens,
                temperature=temperature,
                response_format=response_format,
            )
        except LLMError as exc:
            self.steps.append({"error": exc.code})
            raise
        self.steps.append(
            {
                "content": response.content,
                "tool_calls": [call.model_dump() for call in response.tool_calls],
                "truncated": response.truncated,
            }
        )
        return response


def usage(settings: Settings) -> dict[str, Any]:
    assert settings.gigachat_api_key is not None
    headers = {"Authorization": f"Bearer {settings.gigachat_api_key.get_secret_value()}"}
    response = httpx.get(f"{settings.gigachat_base_url}/usage", headers=headers, timeout=30)
    try:
        return response.json() if response.status_code == 200 else {}
    except ValueError:
        return {}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--mode", choices=["json", "native"], default="json")
    parser.add_argument("--raw", action="store_true", help="print every raw model step")
    parser.add_argument("--schema", action="store_true", help="json mode with a strict schema")
    parser.add_argument("--max-requests", type=int, default=12, help="stop after this many")
    parser.add_argument("messages", nargs="+", help="teacher messages, one per turn")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(name)s %(message)s", stream=sys.stderr)
    for noisy in ("httpx", "httpcore", "openai"):
        # Request logs of the HTTP stack stay off: nothing but our own lines is printed.
        logging.getLogger(noisy).setLevel(logging.WARNING)

    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(
            db_path=Path(tmp) / "try.db",
            stand_now=STAND_NOW,
            llm_tool_mode=args.mode,
            llm_json_schema=args.schema,
        )
        if settings.gigachat_api_key is None:
            print("GIGACHAT_API_KEY не задан в .env", file=sys.stderr)
            return 2

        clock = make_clock(settings)
        conn = connect(settings.db_path)
        init_schema(conn)
        reset_demo(conn, clock)
        deps = build_deps(conn, clock)
        llm = RecordingLLM(GatewayLLM(settings), args.max_requests)
        agent = Agent(
            llm=llm,
            strategy=make_strategy(settings),
            registry=build_registry(),
            turn_budget_seconds=settings.agent_turn_budget_seconds,
        )
        conversation_id = deps.conversations.create(TEACHER_ID)
        before = usage(settings)

        for text in args.messages:
            seen = len(llm.steps)
            reply = agent.handle(
                deps=deps,
                teacher_id=TEACHER_ID,
                conversation_id=conversation_id,
                text=text,
                request_id=new_id("req"),
            )
            print(f"\n>>> {text}")
            print(f"status: {reply.status}; model steps: {len(llm.steps) - seen}")
            for step in reply.trace:
                detail = f" ({step.detail_code})" if step.detail_code else ""
                print(f"  tool: {step.tool} -> {step.status}{detail}")
            if args.raw:
                for step in llm.steps[seen:]:
                    print(f"  raw: {step}")
            print(f"sources: {[source.anchor for source in reply.sources]}")
            print(f"reply:\n{reply.text}")

        after = usage(settings)
        conn.close()

    if before and after:
        spent_requests = after.get("used", 0) - before.get("used", 0)
        spent_tokens = after.get("tokens", 0) - before.get("tokens", 0)
        print(
            f"\nКвота: потрачено {spent_requests} запросов, {spent_tokens} токенов; "
            f"осталось {after.get('remaining')} запросов и {after.get('remainingTokens')} токенов"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
