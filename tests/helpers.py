"""Helpers shared by the tool and agent tests."""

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
