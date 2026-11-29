import httpx
import openai
import pytest
from openai.types.chat import ChatCompletion

from app.config import Settings
from app.llm.client import (
    ChatMessage,
    GatewayLLM,
    LLMError,
    LLMResponse,
    ScriptedLLM,
    ToolCall,
    ToolSpec,
)

KEY = "rk_secret_value"
URL = "https://gateway.test/v1/chat/completions"


def make_settings(**overrides) -> Settings:
    values = {"gigachat_api_key": KEY, "llm_max_retries": 2}
    values.update(overrides)
    return Settings(_env_file=None, **values)


def completion(content=None, tool_calls=None, finish_reason="stop") -> ChatCompletion:
    message = {"role": "assistant", "content": content}
    if tool_calls is not None:
        message["tool_calls"] = [
            {"id": tc_id, "type": "function", "function": {"name": name, "arguments": args}}
            for tc_id, name, args in tool_calls
        ]
    return ChatCompletion.model_validate(
        {
            "id": "cmpl-1",
            "object": "chat.completion",
            "created": 0,
            "model": "ai-sage/GigaChat3-10B-A1.8B",
            "choices": [{"index": 0, "finish_reason": finish_reason, "message": message}],
        }
    )


def status_error(cls, status: int, headers: dict[str, str] | None = None):
    request = httpx.Request("POST", URL)
    response = httpx.Response(status, headers=headers or {}, request=request)
    return cls(f"status {status}", response=response, body=None)


def timeout_error():
    return openai.APITimeoutError(request=httpx.Request("POST", URL))


class FakeCompletions:
    def __init__(self, results):
        self.results = list(results)
        self.calls: list[dict] = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


class FakeClient:
    def __init__(self, results):
        self.completions = FakeCompletions(results)
        self.chat = self

    @property
    def calls(self) -> list[dict]:
        return self.completions.calls


def make_llm(results, **overrides):
    fake = FakeClient(results)
    sleeps: list[float] = []
    llm = GatewayLLM(make_settings(**overrides), client=fake, sleep=sleeps.append)
    return llm, fake, sleeps


USER = [ChatMessage(role="user", content="Что у меня завтра?")]
SCHEDULE_TOOL = ToolSpec(
    name="get_schedule",
    description="Расписание преподавателя",
    parameters={"type": "object", "properties": {"period": {"type": "string"}}},
)


def test_passes_model_messages_tools_and_temperature_zero():
    llm, fake, _ = make_llm([completion(content="Готово")])
    messages = [
        ChatMessage(role="system", content="Ты ассистент"),
        ChatMessage(role="user", content="Что у меня завтра?"),
        ChatMessage(
            role="assistant",
            tool_calls=[ToolCall(id="c1", name="get_schedule", arguments={"period": "завтра"})],
        ),
        ChatMessage(role="tool", content="Пар нет", tool_call_id="c1", name="get_schedule"),
    ]

    result = llm.complete(messages, tools=[SCHEDULE_TOOL])

    assert result == LLMResponse(content="Готово", tool_calls=[])
    kwargs = fake.calls[0]
    assert kwargs["model"] == "ai-sage/GigaChat3-10B-A1.8B"
    assert kwargs["temperature"] == 0.0
    assert kwargs["max_tokens"] == 2048
    assert kwargs["tools"] == [
        {
            "type": "function",
            "function": {
                "name": "get_schedule",
                "description": "Расписание преподавателя",
                "parameters": SCHEDULE_TOOL.parameters,
            },
        }
    ]
    sent = kwargs["messages"]
    assert sent[0] == {"role": "system", "content": "Ты ассистент"}
    assert sent[1] == {"role": "user", "content": "Что у меня завтра?"}
    assert sent[2]["role"] == "assistant"
    assert sent[2]["tool_calls"][0]["id"] == "c1"
    assert sent[2]["tool_calls"][0]["function"]["name"] == "get_schedule"
    assert sent[2]["tool_calls"][0]["function"]["arguments"] == '{"period": "завтра"}'
    assert sent[3] == {"role": "tool", "tool_call_id": "c1", "content": "Пар нет"}


def test_no_tools_key_when_tools_absent():
    llm, fake, _ = make_llm([completion(content="Привет")])
    llm.complete(USER)
    assert "tools" not in fake.calls[0]


def test_parses_tool_call_arguments():
    llm, _, _ = make_llm(
        [
            completion(
                tool_calls=[
                    ("call_1", "get_schedule", '{"period": "today", "limit": 3}'),
                    ("call_2", "search_course", '{"query": "JOIN"}'),
                ]
            )
        ]
    )

    result = llm.complete(USER, tools=[SCHEDULE_TOOL])

    assert result.content is None
    assert result.tool_calls == [
        ToolCall(id="call_1", name="get_schedule", arguments={"period": "today", "limit": 3}),
        ToolCall(id="call_2", name="search_course", arguments={"query": "JOIN"}),
    ]


def test_rate_limit_twice_then_success_sleeps_1_then_2():
    llm, fake, sleeps = make_llm(
        [
            status_error(openai.RateLimitError, 429),
            status_error(openai.RateLimitError, 429),
            completion(content="ok"),
        ]
    )

    result = llm.complete(USER)

    assert result.content == "ok"
    assert sleeps == [1.0, 2.0]
    assert len(fake.calls) == 3


def test_retry_after_header_is_honoured_and_capped():
    llm, fake, sleeps = make_llm(
        [
            status_error(openai.RateLimitError, 429, {"Retry-After": "5"}),
            status_error(openai.RateLimitError, 429, {"Retry-After": "60"}),
            completion(content="ok"),
        ]
    )

    assert llm.complete(USER).content == "ok"
    assert sleeps == [5.0, 10.0]
    assert len(fake.calls) == 3


def test_connection_and_server_errors_are_retried_as_unavailable():
    request = httpx.Request("POST", URL)
    llm, fake, sleeps = make_llm(
        [
            openai.APIConnectionError(request=request),
            status_error(openai.InternalServerError, 503),
            status_error(openai.InternalServerError, 502),
        ]
    )

    with pytest.raises(LLMError) as info:
        llm.complete(USER)

    assert info.value.code == "unavailable"
    assert len(fake.calls) == 3
    assert sleeps == [1.0, 2.0]


def test_timeout_exhausts_retries_and_raises_timeout():
    llm, fake, sleeps = make_llm([timeout_error(), timeout_error(), timeout_error()])

    with pytest.raises(LLMError) as info:
        llm.complete(USER)

    assert info.value.code == "timeout"
    assert len(fake.calls) == 3
    assert sleeps == [1.0, 2.0]


def test_non_retryable_api_error_raises_unavailable_without_retry():
    llm, fake, sleeps = make_llm([status_error(openai.BadRequestError, 400), completion("x")])

    with pytest.raises(LLMError) as info:
        llm.complete(USER)

    assert info.value.code == "unavailable"
    assert len(fake.calls) == 1
    assert sleeps == []


def test_malformed_tool_arguments_raise_bad_response():
    for bad in ("{not json", '["a", "b"]', '"text"'):
        llm, _, _ = make_llm([completion(tool_calls=[("c1", "get_schedule", bad)])])
        with pytest.raises(LLMError) as info:
            llm.complete(USER, tools=[SCHEDULE_TOOL])
        assert info.value.code == "bad_response"


def test_empty_choices_raise_bad_response():
    empty = completion(content="x").model_copy(update={"choices": []})
    llm, _, _ = make_llm([empty])

    with pytest.raises(LLMError) as info:
        llm.complete(USER)

    assert info.value.code == "bad_response"


def test_missing_key_raises_not_configured_without_request():
    fake = FakeClient([completion(content="never")])
    llm = GatewayLLM(Settings(_env_file=None, gigachat_api_key=None), client=fake)

    with pytest.raises(LLMError) as info:
        llm.complete(USER)

    assert info.value.code == "not_configured"
    assert fake.calls == []


def test_builds_openai_client_from_settings(monkeypatch):
    captured: dict = {}

    class RecordingOpenAI:
        def __init__(self, **kwargs):
            captured.update(kwargs)

    monkeypatch.setattr(openai, "OpenAI", RecordingOpenAI)
    GatewayLLM(make_settings(llm_timeout_seconds=12.5))

    assert captured == {
        "base_url": "https://contest.ctai.dev/v1",
        "api_key": KEY,
        "timeout": 12.5,
        "max_retries": 0,
    }


def test_api_key_is_not_exposed_in_repr_or_error_text():
    # The gateway's error echoes the key in its message and body; none of it may surface.
    request = httpx.Request("POST", URL, headers={"Authorization": f"Bearer {KEY}"})
    response = httpx.Response(401, request=request)
    leaky = openai.AuthenticationError(
        f"invalid api key {KEY}", response=response, body={"error": f"bad key {KEY}"}
    )
    assert KEY in str(leaky)
    llm, _, _ = make_llm([leaky])

    assert KEY not in repr(llm)
    with pytest.raises(LLMError) as info:
        llm.complete(USER)
    assert KEY not in str(info.value)
    assert KEY not in repr(info.value)
    assert info.value.__cause__ is None and info.value.__suppress_context__


def test_scripted_llm_replays_and_records_calls():
    first = LLMResponse(content="первый")
    seen: list[int] = []

    def dynamic(messages, tools):
        seen.append(len(messages))
        return LLMResponse(tool_calls=[ToolCall(id="c1", name=tools[0].name, arguments={})])

    scripted = ScriptedLLM([first, LLMError("rate_limited"), dynamic])

    assert scripted.complete(USER) is first
    with pytest.raises(LLMError) as info:
        scripted.complete(USER, tools=[SCHEDULE_TOOL])
    assert info.value.code == "rate_limited"
    third = scripted.complete(USER + USER, tools=[SCHEDULE_TOOL])
    assert third.tool_calls[0].name == "get_schedule"
    assert seen == [2]

    assert len(scripted.calls) == 3
    assert scripted.calls[0] == (USER, None)
    assert scripted.calls[1] == (USER, [SCHEDULE_TOOL])
    assert scripted.calls[2][0] == USER + USER

    with pytest.raises(AssertionError, match="script exhausted"):
        scripted.complete(USER)


def test_scripted_llm_records_a_snapshot_of_messages():
    scripted = ScriptedLLM([LLMResponse(content="ok")])
    messages = list(USER)

    scripted.complete(messages)
    messages.append(ChatMessage(role="assistant", content="ok"))

    assert scripted.calls[0][0] == USER


def test_length_finish_reason_marks_the_reply_truncated():  # I3
    llm, _, _ = make_llm([completion("Сегодня у вас две па", finish_reason="length")])

    result = llm.complete(USER)

    assert result.truncated is True and result.content == "Сегодня у вас две па"


def test_failed_attempts_are_logged_without_exception_text(caplog):  # I7
    marker = "MARKER-upstream-echo"
    request = httpx.Request("POST", URL)
    error = openai.InternalServerError(
        marker, response=httpx.Response(503, request=request), body=None
    )
    llm, _, _ = make_llm([error, error, error])

    with caplog.at_level("WARNING", logger="app.llm"), pytest.raises(LLMError):
        llm.complete(USER)

    messages = [record.getMessage() for record in caplog.records]
    assert "llm attempt 1 failed: InternalServerError status=503" in messages
    assert "llm request failed: code=unavailable attempts=3" in messages
    assert all(marker not in m and KEY not in m for m in messages)


def test_max_tokens_comes_from_settings_unless_the_caller_passes_it():  # I3
    llm, fake, _ = make_llm([completion("a"), completion("b")], llm_max_tokens=512)

    llm.complete(USER)
    llm.complete(USER, max_tokens=64)

    assert [call["max_tokens"] for call in fake.calls] == [512, 64]


def test_response_format_is_sent_only_when_given():
    fake = FakeClient([completion(content="{}"), completion(content="ok")])
    llm = GatewayLLM(make_settings(), client=fake)
    schema = {"type": "json_schema", "json_schema": {"name": "x", "schema": {"type": "object"}}}

    llm.complete([ChatMessage(role="user", content="a")], response_format=schema)
    llm.complete([ChatMessage(role="user", content="b")])

    assert fake.calls[0]["response_format"] == schema
    assert "response_format" not in fake.calls[1]
