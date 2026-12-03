import re

import pytest

from app.agent import compose
from app.agent.drafting import stage_durations
from app.agent.fallback import COOL_DOWN_SECONDS, FallbackLLM
from app.agent.offline import SMALL_TALK, OfflineLLM, offline_plan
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
        (
            "Нужна практика по JOIN для ИС-21: план пары и домашка",
            lambda p: p.make == ["lesson_plan", "assignment"],
        ),
        (
            "Сделай слайды по JOIN для ИС-21",
            lambda p: p.make == ["slides"] and p.group == "ИС-21" and "join" in p.search.casefold(),
        ),
        ("Нужна презентация по JOIN", lambda p: p.make == ["slides"]),
        # A question about a draft's kind, or a request to show one, creates nothing.
        *(
            (text, lambda p: p.make == [])
            for text in (
                "Какое задание по JOIN для ИС-21?",
                "Что в задании?",
                "Когда сдавать домашку?",
                "Что такое объявление?",
                "Покажи план занятия на завтра",
                "Есть ли задание по JOIN",
                "В каком курсе объявление",
            )
        ),
    ],
)
def test_offline_plan(text, check):
    assert check(offline_plan(text, COURSES_LINE))


def test_offline_plan_deadline_without_a_time_is_end_of_day():
    plan = offline_plan("Поставь срок 06.12.2026", COURSES_LINE)
    assert plan.deadline == "06.12.2026 23:59"


def test_offline_search_keeps_at_most_eight_words():
    text = "Какие критерии оценки практики по JOIN INNER LEFT RIGHT FULL CROSS SELF?"
    assert len(offline_plan(text, COURSES_LINE).search.split()) == 8


def test_malformed_stand_time_gives_no_deadline():
    context = f"Сейчас 31.02.2026 08:00, среда.\n{COURSES_LINE}"
    plan = offline_plan("Срок сдачи 06.12.2026 в 18:00", context)
    assert plan.deadline == ""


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
    suggestions = compose.suggestions(llm, title="Практика 4", sections=[section(1, "JOIN")])
    lines = suggestions.splitlines()
    assert len(lines) == 2 and all(line.startswith("- ") for line in lines)
    assert not re.search(r"\d", suggestions)
    talk = compose.small_talk(llm, history=[ChatMessage(role="user", content="Привет 10.12")])
    assert talk and not re.search(r"\d", talk)
    points = compose.slides_points(llm, sections=[section(1, "JOIN 4")])
    assert len(points) == 3 and all(points) and not any(re.search(r"\d", p) for p in points)


def test_offline_never_writes_the_instruction_into_a_draft():  # wave 6
    llm = OfflineLLM()
    added = compose.addition(llm, request="Измени задание, добавь пункт про NULL", body="Текст.")
    assert added == "Пункт про NULL"
    added = compose.addition(llm, request="Допиши в конец: Сдайте вовремя.", body="Текст.")
    assert added == "Сдайте вовремя."
    for request, fragment in (
        ("Добавь пункт про NULL, пожалуйста", "Пункт про NULL"),
        ("Добавь пункт про NULL?", "Пункт про NULL"),
        ("Добавь требование назвать файл по фамилии", "Требование назвать файл по фамилии"),
    ):
        assert compose.addition(llm, request=request, body="Текст.") == fragment
    # An instruction, a bare object or a single word is not a fragment: nothing is added.
    for request in (
        "Добавь",
        "Добавь в задание:",
        "Дополни задание",
        "Добавь в задание",
        "Измени текст задания: сделай понятнее, добавь пример",
        "Добавь: исправь опечатки",
    ):
        with pytest.raises(LLMError) as raised:
            compose.addition(llm, request=request, body="Текст.")
        assert raised.value.code == "needs_model"
    # Any other edit needs the model: the stand-in does not guess a line.
    with pytest.raises(LLMError) as raised:
        compose.revision(llm, request="Убери вторую строку", lines=["Один", "Два"])
    assert raised.value.code == "needs_model"
    for request in ("Напиши объявление для ИС-21 о переносе занятия", "Объявление для ИС-21:"):
        with pytest.raises(LLMError) as raised:
            compose.announcement(llm, request=request, course_title="Базы данных", group="ИС-21")
        assert raised.value.code == "needs_model"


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


def test_small_talk_names_the_slides_and_the_review():  # final minor 6
    for text in (compose.SMALL_TALK_SYSTEM, OfflineLLM().complete(SMALL_TALK_MESSAGES).content):
        assert "слайды" in text and "проверить присланную работу студента" in text


def test_offline_small_talk_reads_the_rules_with_the_context():
    system = f"{compose.SMALL_TALK_SYSTEM}\n\nСегодня 02.12.2026, среда."
    messages = [
        ChatMessage(role="system", content=system),
        ChatMessage(role="user", content="Привет"),
    ]
    assert OfflineLLM().complete(messages).content == SMALL_TALK


def test_offline_general_answer_needs_the_model():
    with pytest.raises(LLMError) as raised:
        compose.general_answer(
            OfflineLLM(),
            history=[ChatMessage(role="user", content="Что такое индекс?")],
            context="Сегодня 02.12.2026, среда.",
        )
    assert raised.value.code == "needs_model"


class Timer:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def fallback(script):
    primary = ScriptedLLM(script)
    timer = Timer()
    return FallbackLLM(primary, OfflineLLM(), timer=timer), primary, timer


@pytest.mark.parametrize("code", ["timeout", "rate_limited", "unavailable", "not_configured"])
def test_fallback_uses_the_secondary_only_on_transport_errors(code):
    llm, _, _ = fallback([LLMError(code)])
    response = llm.complete(SMALL_TALK_MESSAGES)
    assert response.offline is True and response.content
    llm, _, _ = fallback([said("Здравствуйте.")])
    response = llm.complete(SMALL_TALK_MESSAGES)
    assert response.offline is False and response.content == "Здравствуйте."


def test_failure_skips_the_primary_for_a_cool_down():
    llm, primary, timer = fallback([LLMError("timeout"), said("Снова на связи.")])
    assert llm.complete(SMALL_TALK_MESSAGES).offline is True
    timer.now += COOL_DOWN_SECONDS - 1
    assert llm.complete(SMALL_TALK_MESSAGES).offline is True
    assert len(primary.calls) == 1  # skipped within the cool-down
    timer.now += 1
    response = llm.complete(SMALL_TALK_MESSAGES)
    assert response.offline is False and response.content == "Снова на связи."
    assert len(primary.calls) == 2


def test_success_starts_no_cool_down():
    llm, primary, _ = fallback([said("Один."), said("Два.")])
    assert llm.complete(SMALL_TALK_MESSAGES).content == "Один."
    assert llm.complete(SMALL_TALK_MESSAGES).content == "Два."
    assert len(primary.calls) == 2


def test_bad_response_neither_falls_back_nor_cools_down():
    llm, primary, _ = fallback([LLMError("bad_response"), said("Ответ.")])
    with pytest.raises(LLMError) as raised:
        llm.complete(SMALL_TALK_MESSAGES)
    assert raised.value.code == "bad_response"
    assert llm.complete(SMALL_TALK_MESSAGES).content == "Ответ."
    assert len(primary.calls) == 2
