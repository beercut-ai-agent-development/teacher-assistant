import re

import pytest

from app.agent import compose
from app.agent.drafting import stage_durations
from app.agent.offline import FallbackLLM, OfflineLLM, offline_plan
from app.agent.plan import PlannerContext, TurnPlan, make_plan
from app.llm.client import ChatMessage, LLMError, ScriptedLLM
from app.sources.materials import Section
from tests.conftest import STAND_NOW
from tests.helpers import PLAN_DEFAULTS, said

COURSES_LINE = (
    "Курсы преподавателя: «Базы данных» (группы: ИС-21); «Анализ данных» (группы: ПИ-22)."
)
COURSES = [("Базы данных", ["ИС-21"]), ("Анализ данных", ["ПИ-22"])]
ANNOUNCEMENT_REQUEST = "Напиши объявление для ИС-21: практика 4 декабря пройдёт в аудитории А-101"
LESSON = {
    "date": "02.12.2026",
    "time": "09:00–10:30",
    "course": "Базы данных",
    "kind": "практика",
    "group": "ИС-21",
    "room": "А-305",
    "topic": "SQL JOIN",
    "duration_minutes": 90,
}


def section(number, text):
    return Section(
        anchor=f"db/doc#s{number}",
        course_id="db",
        document_slug="doc",
        document_title="Практика 4",
        section_title=f"Раздел {number}",
        text=text,
    )


def words(text):
    return re.findall(r"\w+", text.casefold())


@pytest.mark.parametrize(
    ("text", "check"),
    [
        ("Что у меня сегодня?", lambda p: p == TurnPlan(schedule="today")),
        ("Опубликуй", lambda p: p == TurnPlan(publish=True)),
        ("Привет", lambda p: p == TurnPlan(**PLAN_DEFAULTS)),
        (
            "Что сдавать по JOIN?",
            lambda p: "join" in p.search.casefold() and p.course == "" and p.make == [],
        ),
        (
            "Подготовь план занятия и задание по JOIN для ИС-21",
            lambda p: (
                p.make == ["lesson_plan", "assignment"]
                and p.group == "ИС-21"
                and "join" in p.search.casefold()
            ),
        ),
        (
            "Какой дедлайн практики для ИС-21?",
            lambda p: p.search != "" and p.group == "ИС-21",
        ),
        (
            "Срок сдачи 06.12.2026 в 18:00, опубликуй задание",
            lambda p: p.deadline == "06.12.2026 18:00" and p.publish and p.make == [],
        ),
        (
            "Измени текст задания: добавь требование назвать файл по фамилии",
            lambda p: p.edit and p.make == [] and not p.publish,
        ),
        (
            ANNOUNCEMENT_REQUEST,
            lambda p: p.make == ["announcement"] and p.group == "ИС-21" and p.search == "",
        ),
        (
            "Что сдавать по JOIN в курсе Анализ данных?",
            lambda p: p.course == "Анализ данных" and "join" in p.search.casefold(),
        ),
    ],
)
def test_offline_plan(text, check):
    assert check(offline_plan(text, COURSES_LINE))


def test_offline_plan_deadline_without_a_time_is_end_of_day():
    plan = offline_plan("Поставь срок 06.12.2026", COURSES_LINE)
    assert plan.deadline == "06.12.2026 23:59"


def test_offline_llm_answers_the_planner_with_valid_json():
    offline = OfflineLLM()
    llm = ScriptedLLM([lambda messages, tools: offline.complete(messages)])
    context = PlannerContext(now=STAND_NOW, courses=COURSES, draft=None, previous=[])
    plan = make_plan(llm, context, "Что у меня сегодня?")
    assert plan == TurnPlan(schedule="today")
    assert len(llm.calls) == 1


def test_offline_answer_quotes_the_first_section_and_cites_it():
    first = (
        "Нужно сдать файл join_result.csv. " * 12
        + "Критерии: файл открывается и столбцы названы как в задании."
    )
    sections = [section(1, first), section(2, "Второй раздел 10.12.2026.")]
    text = compose.answer(
        OfflineLLM(), question="Что сдавать?", sections=sections, lessons=[LESSON]
    )
    assert text.endswith(" [1]")
    quoted = text.removesuffix(" [1]")
    assert quoted and first.startswith(quoted)
    assert len(quoted) <= 300 and quoted.endswith(".")
    short = compose.answer(OfflineLLM(), question="?", sections=[section(1, "Без точки")])
    assert short == "Без точки [1]"


def test_offline_texts_never_add_facts():  # Review Focus 4
    llm = OfflineLLM()
    body = compose.announcement(
        llm,
        request=ANNOUNCEMENT_REQUEST,
        course_title="Базы данных",
        group="ИС-21",
        lessons=[LESSON],
    )
    assert body.startswith("Уважаемые студенты! ")
    assert set(words(body.removeprefix("Уважаемые студенты! "))) <= set(words(ANNOUNCEMENT_REQUEST))
    assert "305" not in body  # the lesson's room is not the teacher's words
    for request in (
        "Добавь в задание пункт про оформление кода",
        "Измени текст задания: добавь требование назвать файл по фамилии",
    ):
        added = compose.addition(llm, request=request, body="Два запроса к базе shop.")
        assert added and set(words(added)) <= set(words(request))
        assert not added.casefold().startswith(("добав", "допиш"))
    fields = compose.lesson_plan_fields(
        llm, lesson=LESSON, durations=stage_durations(90), sections=[section(1, "JOIN 4")]
    )
    values = list(fields.model_dump().values())
    assert len(values) == 7 and all(value.strip() for value in values)
    assert not any(re.search(r"\d", value) for value in values)
    edit = compose.revision(llm, request="Убери вторую строку", lines=["Один", "Два"])
    assert (edit.line, edit.text) == (0, "Убери вторую строку")
    suggestions = compose.suggestions(llm, title="Практика 4", sections=[section(1, "JOIN")])
    lines = suggestions.splitlines()
    assert len(lines) == 2 and all(line.startswith("- ") for line in lines)
    assert not re.search(r"\d", suggestions)
    talk = compose.small_talk(llm, history=[ChatMessage(role="user", content="Привет 10.12")])
    assert talk and not re.search(r"\d", talk)


def test_unknown_request_gets_an_empty_reply():
    llm = OfflineLLM()
    other = [
        ChatMessage(role="system", content="Другой запрос"),
        ChatMessage(role="user", content="Текст"),
    ]
    assert llm.complete(other).content == ""
    assert llm.complete([ChatMessage(role="user", content="Текст")]).content == ""
    with pytest.raises(LLMError) as raised:
        compose.answer(
            ScriptedLLM([lambda messages, tools: llm.complete(other)]),
            question="?",
            sections=[section(1, "Текст")],
        )
    assert raised.value.code == "bad_response"


SMALL_TALK_MESSAGES = [
    ChatMessage(role="system", content=compose.SMALL_TALK_SYSTEM),
    ChatMessage(role="user", content="Привет"),
]


@pytest.mark.parametrize("code", ["timeout", "rate_limited", "unavailable", "not_configured"])
def test_fallback_uses_the_secondary_only_on_transport_errors(code):
    fallback = FallbackLLM(ScriptedLLM([LLMError(code)]), OfflineLLM())
    response = fallback.complete(SMALL_TALK_MESSAGES)
    assert response.offline is True and response.content
    online = FallbackLLM(ScriptedLLM([said("Здравствуйте.")]), OfflineLLM())
    response = online.complete(SMALL_TALK_MESSAGES)
    assert response.offline is False and response.content == "Здравствуйте."
    broken = FallbackLLM(ScriptedLLM([LLMError("bad_response")]), OfflineLLM())
    with pytest.raises(LLMError) as raised:
        broken.complete(SMALL_TALK_MESSAGES)
    assert raised.value.code == "bad_response"
