"""Helpers shared by the tool, agent and API tests."""

import json

from app.agent.deps import build_deps
from app.agent.orchestrator import Agent
from app.agent.tools import ToolContext, build_registry
from app.db.connection import connect
from app.ids import new_id
from app.llm.client import LLMResponse, ScriptedLLM

PLAN_DEFAULTS = {
    "schedule": "none",
    "search": "",
    "course": "",
    "group": "",
    "make": [],
    "edit": False,
    "deadline": "",
    "publish": False,
}

LESSON_FIELDS = {
    "results": "Студенты пишут INNER JOIN; студенты пишут LEFT JOIN.",
    "intro": "Цели занятия и учебная база shop.",
    "explain": "Разбор INNER JOIN и LEFT JOIN на таблицах customers и orders.",
    "practice": "Студенты пишут два запроса к базе shop.",
    "review": "Сравнение числа строк двух запросов.",
    "wrapup": "Итоги и домашнее задание по практике 4.",
    "activity": "Студенты пишут два запроса и получают файл practice4.sql.",
}


def plan(**fields):
    """A full turn plan as the model returns it: the given fields over the defaults."""
    return LLMResponse(content=json.dumps({**PLAN_DEFAULTS, **fields}, ensure_ascii=False))


def said(text):
    return LLMResponse(content=text)


def lesson_fields(**over):
    return LLMResponse(content=json.dumps({**LESSON_FIELDS, **over}, ensure_ascii=False))


def make_agent(script, **kw):
    llm = ScriptedLLM(script)
    return Agent(llm=llm, registry=build_registry(), **kw), llm


def ask(agent, deps, conversation_id, text, **kw):
    return agent.handle(
        deps=deps,
        teacher_id="teacher-demo",
        conversation_id=conversation_id,
        text=text,
        request_id=new_id("req"),
        **kw,
    )


def ctx(deps, text, conversation_id=None):
    cid = conversation_id or deps.conversations.create("teacher-demo")
    deps.conversations.append(cid, "user", text)
    return ToolContext(
        deps=deps,
        teacher_id="teacher-demo",
        conversation_id=cid,
        request_id="req_1",
        trace_id="trc_1",
        user_text=text,
    )


def draft_args(**over):
    base = {
        "kind": "assignment",
        "course": "db",
        "group": "ИС-21",
        "title": "Практика 4",
        "body": "Два запроса",
        "source_anchors": ["db/praktika-4#zadanie"],
    }
    return {**base, **over}


def create_draft(
    client, *, teacher_id="teacher-demo", text="Подготовь задание по практике 4 для ИС-21", **over
):
    """A draft saved in the app's database through `save_draft`, as the agent saves one."""
    conn = connect(client.app.state.settings.db_path)
    try:
        deps = build_deps(conn, client.app.state.clock)
        cid = deps.conversations.create(teacher_id)
        deps.conversations.append(cid, "user", text)
        context = ToolContext(
            deps=deps,
            teacher_id=teacher_id,
            conversation_id=cid,
            request_id=new_id("req"),
            trace_id=new_id("trc"),
            user_text=text,
        )
        result = build_registry().execute(context, "save_draft", draft_args(**over))
    finally:
        conn.close()
    assert result.status == "ok", result.detail_code
    return result.draft_id


def login(client, teacher_id="teacher-demo", **body):
    r = client.post("/api/auth/demo-login", json={"teacher_id": teacher_id, **body})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def chat(client, headers, text, conversation_id=None):
    body = (
        {"text": text}
        if conversation_id is None
        else {"text": text, "conversation_id": conversation_id}
    )
    r = client.post("/api/chat", json=body, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()
