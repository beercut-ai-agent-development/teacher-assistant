import json

import pytest

from app.config import Settings
from app.llm.client import ChatMessage, LLMError, LLMResponse, ScriptedLLM, ToolCall, ToolSpec
from app.llm.toolcalling import (
    JsonToolCalling,
    NativeToolCalling,
    compact_schema,
    make_strategy,
    response_schema,
)

TOOLS = [
    ToolSpec(
        name="get_schedule",
        description="Расписание преподавателя за период",
        parameters={"type": "object", "properties": {"period": {"type": "string"}}},
    ),
    ToolSpec(
        name="search_course",
        description="Поиск по материалам курса",
        parameters={"type": "object", "properties": {"query": {"type": "string"}}},
    ),
]

MESSAGES = [
    ChatMessage(role="system", content="Ты ассистент преподавателя."),
    ChatMessage(role="user", content="Что у меня сегодня?"),
]

REPAIR = (
    'Ответ не соответствует формату. Верни один JSON-объект: {"tool": …, "arguments": {…}} '
    'или {"final": "…"}.'
)


def test_native_passes_tools_and_keeps_only_first_call():
    scripted = ScriptedLLM(
        [
            LLMResponse(
                tool_calls=[
                    ToolCall(id="a", name="get_schedule", arguments={"period": "today"}),
                    ToolCall(id="b", name="search_course", arguments={"query": "JOIN"}),
                ]
            )
        ]
    )

    result = NativeToolCalling().step(scripted, MESSAGES, TOOLS)

    assert result.tool_calls == [
        ToolCall(id="a", name="get_schedule", arguments={"period": "today"})
    ]
    assert scripted.calls == [(MESSAGES, TOOLS)]


def test_native_parses_raw_function_call_text():
    raw = 'function call<|role_sep|>\n{"name": "get_schedule", "arguments": {"period": "today"}}'
    scripted = ScriptedLLM([LLMResponse(content=raw)])

    result = NativeToolCalling().step(scripted, MESSAGES, TOOLS)

    assert len(result.tool_calls) == 1
    assert result.tool_calls[0].name == "get_schedule"
    assert result.tool_calls[0].arguments == {"period": "today"}
    assert result.tool_calls[0].id
    assert result.content is None


def test_native_parses_raw_call_without_role_sep_marker():
    raw = 'function call\n{"name": "search_course", "arguments": {"query": "JOIN"}}'
    scripted = ScriptedLLM([LLMResponse(content=raw)])

    result = NativeToolCalling().step(scripted, MESSAGES, TOOLS)

    assert [(c.name, c.arguments) for c in result.tool_calls] == [
        ("search_course", {"query": "JOIN"})
    ]
    assert result.content is None


def test_native_plain_text_is_returned_unchanged():
    scripted = ScriptedLLM([LLMResponse(content="Сегодня пар нет.")])

    result = NativeToolCalling().step(scripted, MESSAGES, TOOLS)

    assert result == LLMResponse(content="Сегодня пар нет.", tool_calls=[])


def test_json_mode_injects_catalogue_and_sends_no_tools():
    scripted = ScriptedLLM([LLMResponse(content='{"final": "Пар нет"}')])

    JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    sent, tools = scripted.calls[0]
    assert tools is None
    system = sent[0]
    assert system.role == "system"
    assert system.content.startswith("Ты ассистент преподавателя.")
    for spec in TOOLS:
        assert spec.name in system.content
        assert spec.description in system.content
        assert json.dumps(spec.parameters, ensure_ascii=False) in system.content
    assert '{"tool": "<name>", "arguments": {' in system.content
    assert '{"final": "<text>"}' in system.content
    assert sent[1] == MESSAGES[1]
    assert MESSAGES[0].content == "Ты ассистент преподавателя."


def test_json_mode_adds_system_message_when_missing():
    scripted = ScriptedLLM([LLMResponse(content='{"final": "ok"}')])

    JsonToolCalling().step(scripted, [MESSAGES[1]], TOOLS)

    sent, _ = scripted.calls[0]
    assert sent[0].role == "system"
    assert "get_schedule" in sent[0].content
    assert sent[1] == MESSAGES[1]


def test_json_mode_parses_fenced_tool_call():
    reply = 'Вот вызов:\n```json\n{"tool": "search_course", "arguments": {"query": "JOIN"}}\n```'
    scripted = ScriptedLLM([LLMResponse(content=reply)])

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert len(result.tool_calls) == 1
    assert result.tool_calls[0].name == "search_course"
    assert result.tool_calls[0].arguments == {"query": "JOIN"}
    assert result.tool_calls[0].id
    assert result.content is None


def test_json_mode_final_object_and_plain_prose_are_final_text():
    scripted = ScriptedLLM(
        [
            LLMResponse(content='{"final": "Сегодня у вас две пары."}'),
            LLMResponse(content="Сегодня у вас две пары, {без JSON}."),
        ]
    )
    strategy = JsonToolCalling()

    first = strategy.step(scripted, MESSAGES, TOOLS)
    second = strategy.step(scripted, MESSAGES, TOOLS)

    assert first == LLMResponse(content="Сегодня у вас две пары.", tool_calls=[])
    assert second == LLMResponse(content="Сегодня у вас две пары, {без JSON}.", tool_calls=[])
    assert len(scripted.calls) == 2


def test_json_mode_rewrites_tool_history_as_text():
    history = [
        *MESSAGES,
        ChatMessage(
            role="assistant",
            tool_calls=[ToolCall(id="c1", name="get_schedule", arguments={"period": "today"})],
        ),
        ChatMessage(
            role="tool", content="10:00 Базы данных", tool_call_id="c1", name="get_schedule"
        ),
    ]
    scripted = ScriptedLLM([LLMResponse(content='{"final": "В 10:00 Базы данных"}')])

    JsonToolCalling().step(scripted, history, TOOLS)

    sent, _ = scripted.calls[0]
    assert all(m.role != "tool" for m in sent)
    assert all(not m.tool_calls for m in sent)
    assert sent[2].role == "assistant"
    assert json.loads(sent[2].content) == {"tool": "get_schedule", "arguments": {"period": "today"}}
    assert sent[3] == ChatMessage(
        role="user", content="Результат инструмента get_schedule:\n10:00 Базы данных"
    )


def test_json_mode_repairs_once_then_succeeds():
    scripted = ScriptedLLM(
        [
            LLMResponse(content='{"foo": 1}'),
            LLMResponse(content='{"tool": "get_schedule", "arguments": {"period": "today"}}'),
        ]
    )

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert [(c.name, c.arguments) for c in result.tool_calls] == [
        ("get_schedule", {"period": "today"})
    ]
    assert len(scripted.calls) == 2
    first_sent, _ = scripted.calls[0]
    repair_sent, repair_tools = scripted.calls[1]
    assert repair_tools is None
    assert repair_sent[: len(first_sent)] == first_sent
    assert repair_sent[-2] == ChatMessage(role="assistant", content='{"foo": 1}')
    assert repair_sent[-1] == ChatMessage(role="user", content=REPAIR)


def test_json_mode_two_bad_replies_raise_bad_response():
    scripted = ScriptedLLM(
        [
            LLMResponse(content='{"foo": 1}'),
            LLMResponse(content='{"tool": "get_schedule", "arguments": "today"}'),
        ]
    )

    with pytest.raises(LLMError) as info:
        JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert info.value.code == "bad_response"
    assert len(scripted.calls) == 2


def test_make_strategy_follows_settings():
    native = make_strategy(Settings(_env_file=None, llm_tool_mode="native"))
    json_mode = make_strategy(Settings(_env_file=None, llm_tool_mode="json"))

    assert isinstance(native, NativeToolCalling)
    assert isinstance(json_mode, JsonToolCalling)


def test_json_mode_cut_off_object_goes_to_repair_not_to_the_teacher():  # I3
    fragment = '```json\n{"final": "Сегодня у вас две па'
    scripted = ScriptedLLM(
        [LLMResponse(content=fragment, truncated=True), LLMResponse(content='{"final": "Две."}')]
    )

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert result == LLMResponse(content="Две.")
    assert scripted.calls[1][0][-1] == ChatMessage(role="user", content=REPAIR)


def test_json_mode_two_cut_off_replies_raise_bad_response():  # I3
    scripted = ScriptedLLM(
        [
            LLMResponse(content='{"tool": "get_schedule", "argu', truncated=True),
            LLMResponse(content='Вызов "tool": get_schedule', truncated=True),
        ]
    )

    with pytest.raises(LLMError) as info:
        JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert info.value.code == "bad_response"


def test_json_mode_truncated_prose_stays_final_text():  # I3
    scripted = ScriptedLLM([LLMResponse(content="Сегодня у вас две па", truncated=True)])

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert result.content == "Сегодня у вас две па" and len(scripted.calls) == 1


def test_json_mode_accepts_name_alias_and_missing_arguments():  # I3
    scripted = ScriptedLLM(
        [
            LLMResponse(content='{"name": "search_course", "arguments": {"query": "JOIN"}}'),
            LLMResponse(content='{"tool": "get_schedule"}'),
        ]
    )
    strategy = JsonToolCalling()

    first = strategy.step(scripted, MESSAGES, TOOLS)
    second = strategy.step(scripted, MESSAGES, TOOLS)

    assert [(c.name, c.arguments) for c in first.tool_calls] == [
        ("search_course", {"query": "JOIN"})
    ]
    assert [(c.name, c.arguments) for c in second.tool_calls] == [("get_schedule", {})]
    assert len(scripted.calls) == 2


@pytest.mark.parametrize(
    "reply",
    [
        'toolget_schedule{"arguments": {"period": "today"}}',
        'assistanttoolget_schedule{"period": "today"}',
        ' tool get_schedule {"arguments": {"period": "today"}}',
    ],
)
def test_json_mode_accepts_the_models_shorthand_call_without_repair(reply):
    scripted = ScriptedLLM([LLMResponse(content=reply)])

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert len(scripted.calls) == 1
    assert [(call.name, call.arguments) for call in result.tool_calls] == [
        ("get_schedule", {"period": "today"})
    ]


def test_json_mode_shorthand_with_an_unknown_tool_goes_to_repair():
    scripted = ScriptedLLM(
        [
            LLMResponse(content='assistanttoolGetScheduleArgs{"period": "today"}'),
            LLMResponse(content='{"tool": "get_schedule", "arguments": {"period": "today"}}'),
        ]
    )

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert len(scripted.calls) == 2
    assert scripted.calls[1][0][-1].content == REPAIR
    assert result.tool_calls[0].name == "get_schedule"


PYDANTIC_STYLE = {
    "title": "SaveDraftArgs",
    "type": "object",
    "properties": {
        "title": {"title": "Title", "type": "string", "description": "Заголовок"},
        "group": {
            "anyOf": [{"type": "string"}, {"type": "null"}],
            "default": None,
            "title": "Group",
            "description": "Группа",
        },
    },
    "required": ["title"],
}


def test_compact_schema_drops_titles_and_defaults_but_keeps_an_argument_named_title():
    assert compact_schema(PYDANTIC_STYLE) == {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "Заголовок"},
            "group": {"type": "string", "description": "Группа"},
        },
        "required": ["title"],
    }


def test_json_mode_catalogue_uses_compact_schemas():
    tools = [ToolSpec(name="save_draft", description="Создать черновик", parameters=PYDANTIC_STYLE)]
    scripted = ScriptedLLM([LLMResponse(content='{"final": "ok"}')])

    JsonToolCalling().step(scripted, MESSAGES, tools)

    system = scripted.calls[0][0][0].content
    assert "SaveDraftArgs" not in system and '"default"' not in system
    assert '"title": {"type": "string"' in system


def test_json_mode_sends_a_response_schema_only_when_constrained():
    plain = ScriptedLLM([LLMResponse(content='{"final": "ok"}')])
    JsonToolCalling().step(plain, MESSAGES, TOOLS)
    assert plain.response_formats == [None]

    constrained = ScriptedLLM([LLMResponse(content='{"foo": 1}'), LLMResponse(content="ok")])
    JsonToolCalling(constrained=True).step(constrained, MESSAGES, TOOLS)
    expected = response_schema(TOOLS)
    assert constrained.response_formats == [expected, expected]
    branches = expected["json_schema"]["schema"]["anyOf"]
    assert [b["properties"]["tool"]["enum"] for b in branches[:-1]] == [
        ["get_schedule"],
        ["search_course"],
    ]
    assert branches[-1]["required"] == ["final"] and expected["json_schema"]["strict"] is True


def test_make_strategy_passes_the_schema_setting():
    scripted = ScriptedLLM([LLMResponse(content='{"final": "ok"}')])
    settings = Settings(_env_file=None, llm_tool_mode="json", llm_json_schema=True)

    make_strategy(settings).step(scripted, MESSAGES, TOOLS)

    assert scripted.response_formats == [response_schema(TOOLS)]


def test_shorthand_wins_over_argument_names_that_look_like_protocol_keys():
    tools = [
        ToolSpec(
            name="search_course",
            description="Поиск",
            parameters={"type": "object", "properties": {"name": {"type": "string"}}},
        )
    ]
    scripted = ScriptedLLM(
        [
            LLMResponse(content='toolsearch_course{"name": "JOIN"}'),
            LLMResponse(content='toolsearch_course{"final": "hi"}'),
        ]
    )
    strategy = JsonToolCalling()

    first = strategy.step(scripted, MESSAGES, tools)
    second = strategy.step(scripted, MESSAGES, tools)

    assert (first.tool_calls[0].name, first.tool_calls[0].arguments) == (
        "search_course",
        {"name": "JOIN"},
    )
    assert (second.tool_calls[0].name, second.tool_calls[0].arguments) == (
        "search_course",
        {"final": "hi"},
    )


def test_shorthand_for_a_tool_not_offered_in_this_step_is_not_a_call():
    # `prepare_publication` exists in the registry but is hidden without publish intent.
    scripted = ScriptedLLM(
        [
            LLMResponse(content='toolprepare_publication{"arguments": {}}'),
            LLMResponse(content='toolprepare_publication{"arguments": {}}'),
        ]
    )

    with pytest.raises(LLMError) as info:
        JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert info.value.code == "bad_response" and len(scripted.calls) == 2


def test_shorthand_is_accepted_on_the_repair_round():
    scripted = ScriptedLLM(
        [
            LLMResponse(content='{"foo": 1}'),
            LLMResponse(content='toolget_schedule{"arguments": {"period": "week"}}'),
        ]
    )

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert (result.tool_calls[0].name, result.tool_calls[0].arguments) == (
        "get_schedule",
        {"period": "week"},
    )


def test_truncated_shorthand_goes_to_repair_instead_of_using_an_inner_fragment():
    cut_off = 'toolget_schedule{"arguments": {"period": "today", "meta": {"a": 1}}'
    scripted = ScriptedLLM(
        [
            LLMResponse(content=cut_off),
            LLMResponse(content='{"tool": "get_schedule", "arguments": {"period": "today"}}'),
        ]
    )

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert len(scripted.calls) == 2
    assert result.tool_calls[0].arguments == {"period": "today"}


def test_prose_that_mentions_a_tool_is_plain_text():
    reply = "Могу вызвать tool get_schedule, если уточните период."
    scripted = ScriptedLLM([LLMResponse(content=reply)])

    result = JsonToolCalling().step(scripted, MESSAGES, TOOLS)

    assert result.tool_calls == [] and result.content == reply


def test_response_schema_branches_carry_compact_arguments_and_required_keys():
    tools = [ToolSpec(name="save_draft", description="Создать", parameters=PYDANTIC_STYLE)]

    tool_branch, final_branch = response_schema(tools)["json_schema"]["schema"]["anyOf"]

    assert tool_branch["required"] == ["tool", "arguments"]
    assert tool_branch["additionalProperties"] is False
    assert tool_branch["properties"]["arguments"] == compact_schema(PYDANTIC_STYLE)
    assert final_branch["properties"] == {"final": {"type": "string"}}


def test_compact_schema_keeps_nested_shapes_and_does_not_mutate_its_input():
    schema = {
        "title": "Args",
        "type": "object",
        "properties": {
            "default": {"title": "Default", "type": "string"},
            "kind": {"title": "Kind", "enum": ["a", "b"], "type": "string"},
            "items": {
                "title": "Items",
                "type": "array",
                "default": [],
                "items": {"anyOf": [{"type": "null"}, {"type": "string"}], "title": "Item"},
            },
            "either": {"anyOf": [{"type": "string"}, {"type": "integer"}, {"type": "null"}]},
        },
    }
    snapshot = json.dumps(schema, sort_keys=True)

    compact = compact_schema(schema)

    assert json.dumps(schema, sort_keys=True) == snapshot
    assert compact["properties"]["default"] == {"type": "string"}
    assert compact["properties"]["kind"] == {"enum": ["a", "b"], "type": "string"}
    assert compact["properties"]["items"] == {"type": "array", "items": {"type": "string"}}
    assert len(compact["properties"]["either"]["anyOf"]) == 3
