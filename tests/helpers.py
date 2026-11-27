"""Helpers shared by the tool, agent and API tests."""

import json

from app.agent.orchestrator import Agent
from app.agent.tools import ToolContext, build_registry
from app.ids import new_id
from app.llm.client import LLMResponse, ScriptedLLM, ToolCall
from app.llm.toolcalling import NativeToolCalling


def call(name, **arguments):
    return LLMResponse(tool_calls=[ToolCall(id=new_id("call"), name=name, arguments=arguments)])


def final(text):
    return LLMResponse(content=text)


def make_agent(script, **kw):
    llm = ScriptedLLM(script)
    return Agent(llm=llm, strategy=NativeToolCalling(), registry=build_registry(), **kw), llm


def ask(agent, deps, conversation_id, text):
    return agent.handle(
        deps=deps,
        teacher_id="teacher-demo",
        conversation_id=conversation_id,
        text=text,
        request_id=new_id("req"),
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


def draft_id_from_last_tool_message(messages):
    return json.loads(messages[-1].content.split("\n")[1])["data"]["draft_id"]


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
