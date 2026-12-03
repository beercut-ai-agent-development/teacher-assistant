"""Decks and lesson plans on the topic the teacher asked for, for the day the teacher named, and
on a topic the course materials do not have.

The demo clock is Wed 02.12.2026 08:00. ИС-21 «Базы данных» has «SQL JOIN» on Wed 02.12 09:00 and
«Агрегация» on Fri 04.12 14:00; ПИ-22 «Анализ данных» has «SQL JOIN» on Wed 02.12 11:00. The
materials cover JOIN and aggregation; nothing on OWASP, indexes, machine learning, normalization.
"""

import json
from datetime import date
from io import BytesIO
from pathlib import Path

import pytest
from pptx import Presentation

from app.agent import compose, drafting, render
from app.agent.compose import LESSON_PLAN_SYSTEM, SLIDES_SYSTEM
from app.agent.grounding import named_deadline
from app.agent.offline import OfflineLLM
from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.agent.turn_creation import named_day, slides_asked
from app.export import pptx
from app.llm.client import LLMError, LLMResponse, ScriptedLLM
from tests.helpers import ask, lesson_fields, plan, said

TEACHER = "teacher-demo"
COURSES = [{"id": "da", "title": "Анализ данных"}, {"id": "db", "title": "Базы данных"}]
FIXTURES = Path(__file__).with_name("fixtures")
# GigaChat's replies on the stand (fix round 1): [0] the OWASP plan, [1] and [2] the OWASP deck
# cut off at max_tokens, [3] the plan for «скинь слайды по джоинам», [4] a deck whose goals
# swallowed the keys.
RAW = json.loads((FIXTURES / "gigachat-deck-raw.json").read_text(encoding="utf-8"))
# Where the materials were searched (I7): one course, or every course of the teacher.
DB = "в материалах курса «Базы данных»"
ANY_COURSE = "в материалах ваших курсов"
AGGREGATION_ANCHOR = "db/metodichka#praktika-po-agregacii"
AGGREGATION_POINTS = [
    "GROUP BY объединяет строки с одинаковым значением столбца.",
    "COUNT и SUM считают значения в каждой группе.",
    "HAVING отбирает готовые группы, WHERE — строки до группировки.",
]
AGGREGATION_FIELDS = {
    "results": "Студенты группируют строки; студенты считают итоги по группам.",
    "intro": "Цели занятия и учебная база shop.",
    "explain": "Разбор GROUP BY, COUNT и SUM на таблице orders.",
    "practice": "Студенты пишут запрос с GROUP BY и HAVING.",
    "review": "Сравнение итогов по клиентам.",
    "wrapup": "Итоги и домашнее задание по агрегации.",
    "activity": "Студенты пишут запрос с группировкой и получают итоги по клиентам.",
}
FRIDAY_LESSON = "Занятие: 04.12.2026, 14:00–15:30, практика, группа ИС-21, аудитория А-305."
WEDNESDAY_LESSON = "Занятие: 02.12.2026, 09:00–10:30, практика, группа ИС-21, аудитория А-305."
CODE = "CREATE INDEX orders_customer_idx\n    ON orders (customer_id);"


def model_deck(title, slides=3, **over):
    """A deck as the model writes it: the example on the first explanation slide only."""
    return {
        "title": title,
        "goals": [
            f"Объяснить, что такое «{title}».",
            "Разобрать основные понятия темы.",
            "Применить тему в практическом задании.",
        ],
        "slides": [
            {
                "title": f"{title}: часть {n}",
                "points": [f"Первый тезис части {n}.", f"Второй тезис части {n}."],
                "example": CODE if n == 1 else "",
            }
            for n in range(1, slides + 1)
        ],
        "practice": ["Выполните упражнение по теме.", "Сравните результат с примером."],
        **over,
    }


def deck_reply(title, slides=3, **over):
    return said(json.dumps(model_deck(title, slides, **over), ensure_ascii=False))


def points_reply(points=AGGREGATION_POINTS):
    return said(json.dumps({"points": points}, ensure_ascii=False))


def steps(reply):
    return [(s.tool, s.status) for s in reply.trace]


def drafts_of(deps):
    rows = deps.conn.execute(
        "SELECT id, kind FROM drafts WHERE teacher_id = ? ORDER BY rowid", (TEACHER,)
    ).fetchall()
    return [(row["id"], row["kind"]) for row in rows]


def draft(deps, draft_id):
    return deps.drafts.get(draft_id=draft_id, teacher_id=TEACHER)


def deck_of(deps, reply):
    (stored,) = reply.files
    content = deps.files.get(file_id=stored.id, teacher_id=TEACHER).content
    return stored, Presentation(BytesIO(content))


def titles(deck):
    return [slide.shapes.title.text for slide in deck.slides]


def slide_texts(slide):
    return [p.text for p in slide.placeholders[1].text_frame.paragraphs]


def all_texts(deck):
    return [
        p.text
        for slide in deck.slides
        for shape in slide.shapes
        if shape.has_text_frame
        for p in shape.text_frame.paragraphs
    ]


class RecordingLLM(ScriptedLLM):
    """The scripted model that also records the token cap of each request."""

    def __init__(self, script):
        super().__init__(script)
        self.max_tokens = []

    def complete(self, messages, *, max_tokens=None, **kw):
        self.max_tokens.append(max_tokens)
        return super().complete(messages, max_tokens=max_tokens, **kw)


def run(deps, script, text):
    llm = RecordingLLM(script)
    agent = Agent(llm=llm, registry=build_registry())
    reply = ask(agent, deps, deps.conversations.create(TEACHER), text)
    return reply, llm


def offline_agent():
    return Agent(llm=OfflineLLM(), registry=build_registry())


def subtitle(deck):
    return [p.text for p in deck.slides[0].placeholders[1].text_frame.paragraphs]


def assert_suggested_deck(deps, reply, llm, title, about, where=DB):
    """A deck the model wrote: labelled on its first and last slide and in the reply, quoting
    the topic that was searched; no sources."""
    stored, deck = deck_of(deps, reply)
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == compose.DECK_SYSTEM
    assert titles(deck)[0] == title and titles(deck)[1] == "Цели"
    assert subtitle(deck)[-1] == drafting.MODEL_DECK_LABEL
    assert titles(deck)[-2:] == ["Практическое задание", pptx.NOTICE_TITLE]
    assert "Источники" not in titles(deck)
    notice = " ".join(slide_texts(deck.slides[-1]))
    assert render.nothing_on(where, about) in notice and "предложение ассистента" in notice
    assert "Проверьте" in notice
    assert render.deck_suggested(where, about) in reply.text and "«Материалы»" in reply.text
    assert reply.sources == [] and "Источники:" not in reply.text
    assert not any("JOIN" in text for text in all_texts(deck))
    assert ("export_presentation", "ok") in steps(reply)
    return stored, deck


# --- the rows of the brief's table -------------------------------------------------------------


@pytest.mark.parametrize("search", ["", "презентация агрегация"], ids=["no-search", "search"])
def test_a_slang_deck_on_aggregation_takes_the_aggregation_lesson_and_material(deps, search):
    reply, llm = run(
        deps,
        [plan(schedule="next", search=search, make=["slides"]), points_reply()],
        "сделай презу по агрегации",
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Агрегация, ИС-21.pptx" and titles(deck)[0] == "Агрегация"
    assert deck.slides[0].placeholders[1].text == "Базы данных, группа ИС-21"
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert "Практика по агрегации" in llm.calls[1][0][1].content
    assert "Соединения таблиц" not in llm.calls[1][0][1].content
    assert AGGREGATION_ANCHOR in [s.anchor for s in reply.sources]
    (example,) = [s for s in deck.slides[2].shapes if s.has_text_frame and not s.is_placeholder]
    assert "GROUP BY" in example.text_frame.text
    assert not any("JOIN" in text for text in all_texts(deck))


@pytest.mark.parametrize("search", ["OWASP Top 10", ""], ids=["search", "no-search"])
def test_a_deck_on_owasp_without_its_material_is_written_by_the_model(deps, search):
    reply, llm = run(
        deps,
        [plan(schedule="next", search=search, make=["slides"]), deck_reply("OWASP Top 10")],
        "Сделай презентацию по OWASP Top 10",
    )
    # I7: no course or group was named, so the deck is no course's.
    stored, deck = assert_suggested_deck(
        deps, reply, llm, "OWASP Top 10", "по OWASP Top 10", ANY_COURSE
    )
    assert stored.name == "OWASP Top 10.pptx" and subtitle(deck) == [drafting.MODEL_DECK_LABEL]
    assert titles(deck) == [
        "OWASP Top 10",
        "Цели",
        "OWASP Top 10: часть 1",
        "OWASP Top 10: часть 2",
        "OWASP Top 10: часть 3",
        "Практическое задание",
        pptx.NOTICE_TITLE,
    ]
    assert slide_texts(deck.slides[1]) == model_deck("OWASP Top 10")["goals"]
    (example,) = [s for s in deck.slides[2].shapes if s.has_text_frame and not s.is_placeholder]
    assert example.text_frame.text == CODE
    assert reply.text.startswith("Презентация готова: OWASP Top 10.pptx, слайдов: 7.")
    user = llm.calls[1][0][1].content
    assert "OWASP Top 10" in user and "Практика 4" not in user and "Критерии" not in user
    assert "Курс:" not in user


def test_a_deck_on_machine_learning_is_written_by_the_model(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="машинное обучение", make=["slides"]),
            deck_reply("Машинное обучение"),
        ],
        "Сделай презентацию про машинное обучение",
    )
    stored, _ = assert_suggested_deck(
        deps, reply, llm, "Машинное обучение", "про машинное обучение", ANY_COURSE
    )
    assert stored.name == "Машинное обучение.pptx"
    assert ("search_course", "empty") in steps(reply)
    assert "ничего не найдено" not in reply.text


def test_a_deck_of_ten_slides_on_indexes_has_ten_slides(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="индексы PostgreSQL", make=["slides"]),
            deck_reply("Индексы в PostgreSQL", slides=6),
        ],
        "Сделай презентацию на 10 слайдов про индексы в PostgreSQL",
    )
    stored, deck = assert_suggested_deck(
        deps, reply, llm, "Индексы в PostgreSQL", "про индексы в PostgreSQL", ANY_COURSE
    )
    assert len(deck.slides) == 10
    assert "Слайдов с объяснением: ровно 6" in llm.calls[1][0][1].content
    assert reply.text.startswith("Презентация готова: Индексы в PostgreSQL.pptx, слайдов: 10.")


def test_a_deck_on_normalization_for_a_group_names_the_group(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="нормализация", group="ИС-21", make=["slides"]),
            deck_reply("Нормализация баз данных"),
        ],
        "Сделай презентацию по нормализации для ИС-21",
    )
    stored, deck = assert_suggested_deck(
        deps, reply, llm, "Нормализация баз данных", "по нормализации"
    )
    assert stored.name == "Нормализация баз данных, ИС-21.pptx"
    assert subtitle(deck) == ["Базы данных, группа ИС-21", drafting.MODEL_DECK_LABEL]


@pytest.mark.parametrize("search", ["", "план занятия пятница"], ids=["no-search", "search"])
def test_a_lesson_plan_for_friday_is_the_friday_lesson(deps, search):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search=search, make=["lesson_plan"]),
            lesson_fields(**AGGREGATION_FIELDS),
        ],
        "Сделай план занятия на пятницу",
    )
    assert steps(reply) == [("get_schedule", "ok"), ("search_course", "ok"), ("save_draft", "ok")]
    assert llm.calls[1][0][0].content == LESSON_PLAN_SYSTEM
    saved = draft(deps, reply.draft_id)
    assert saved.current.title == "План занятия: Агрегация"
    assert saved.current.group_id == "ИС-21" and saved.course_id == "db"
    assert FRIDAY_LESSON in saved.current.body
    assert AGGREGATION_ANCHOR in [s.anchor for s in saved.current.sources]


@pytest.mark.parametrize("search", ["агрегация", ""], ids=["search", "no-search"])
def test_a_plan_and_slides_on_aggregation_take_the_friday_lesson(deps, search):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search=search, group="ИС-21", make=["lesson_plan", "slides"]),
            lesson_fields(**AGGREGATION_FIELDS),
            points_reply(),
        ],
        "Подготовь план занятия по агрегации для ИС-21 и слайды к нему",
    )
    assert [kind for _, kind in drafts_of(deps)] == ["lesson_plan"]
    (plan_id, _) = drafts_of(deps)[0]
    saved = draft(deps, plan_id)
    assert saved.current.title == "План занятия: Агрегация"
    assert FRIDAY_LESSON in saved.current.body
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Агрегация, ИС-21.pptx" and titles(deck)[0] == "Агрегация"
    assert len(llm.calls) == 3 and llm.calls[2][0][0].content == SLIDES_SYSTEM
    assert "Практика по агрегации" in llm.calls[2][0][1].content
    assert not any("JOIN" in text for text in all_texts(deck))


# --- what stays as it was ----------------------------------------------------------------------


def test_s9_deck_is_unchanged(deps):  # S9
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="JOIN", group="ИС-21", make=["slides"]),
            points_reply(["JOIN соединяет строки.", "INNER JOIN.", "LEFT JOIN."]),
        ],
        "Сделай слайды по JOIN для ИС-21",
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "SQL JOIN, ИС-21.pptx" and len(deck.slides) == 5
    assert steps(reply) == [
        ("get_schedule", "ok"),
        ("search_course", "ok"),
        ("export_presentation", "ok"),
    ]
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert "db/praktika-4#zadanie" in [s.anchor for s in reply.sources]
    assert pptx.NOTICE_TITLE not in titles(deck)


@pytest.mark.parametrize("make", [["lesson_plan"], ["slides"]])
def test_the_next_lesson_is_still_the_lesson_of_a_request_for_the_next_lesson(deps, make):
    script = [plan(schedule="next", group="ИС-21", make=make)]
    script.append(lesson_fields() if make == ["lesson_plan"] else points_reply())
    text = "Подготовь план к следующему занятию для ИС-21"
    if make == ["slides"]:
        text = "Сделай презентацию к следующему занятию для ИС-21"
    reply, _ = run(deps, script, text)
    if make == ["lesson_plan"]:
        saved = draft(deps, reply.draft_id)
        assert saved.current.title == "План занятия: SQL JOIN"
        assert WEDNESDAY_LESSON in saved.current.body
    else:
        stored, _ = deck_of(deps, reply)
        assert stored.name == "SQL JOIN, ИС-21.pptx"


# --- the day ------------------------------------------------------------------------------------


def test_a_day_without_a_lesson_is_named_with_the_nearest_lessons(deps):
    reply, llm = run(
        deps,
        [plan(schedule="next", group="ИС-21", make=["lesson_plan"])],
        "Сделай план занятия на четверг для ИС-21",
    )
    assert drafts_of(deps) == [] and len(llm.calls) == 1
    assert "На 03.12.2026 занятий в расписании нет" in reply.text
    assert "04.12.2026, 14:00–15:30" in reply.text and "Тема: Агрегация" in reply.text
    assert "02.12.2026, 09:00" in reply.text


@pytest.mark.parametrize(
    ("text", "lesson"),
    [
        ("Сделай план занятия на 04.12 для ИС-21", FRIDAY_LESSON),
        ("Сделай план занятия к пятнице для ИС-21", FRIDAY_LESSON),
        ("Сделай план занятия в среду для ИС-21", WEDNESDAY_LESSON),
    ],
    ids=["date", "dative-weekday", "today-weekday"],
)
def test_a_named_day_picks_that_day_s_lesson(deps, text, lesson):
    reply, _ = run(
        deps,
        [plan(schedule="next", group="ИС-21", make=["lesson_plan"]), lesson_fields()],
        text,
    )
    assert lesson in draft(deps, reply.draft_id).current.body


# --- a lesson plan on a topic outside the materials ---------------------------------------------


def add_normalization_lesson(deps):
    deps.conn.execute(
        "INSERT INTO lessons (id, course_id, group_id, starts_at, ends_at, kind, topic, room)"
        " VALUES ('lesson-n', 'db', 'ИС-21', '2026-12-03T10:00:00+09:00',"
        " '2026-12-03T11:30:00+09:00', 'практика', 'Нормализация', 'А-305')"
    )
    deps.conn.commit()


@pytest.mark.parametrize("schedule", ["next", "tomorrow"])
def test_a_lesson_plan_outside_the_materials_is_labelled_as_suggestions(deps, schedule):
    add_normalization_lesson(deps)
    reply, llm = run(
        deps,
        [
            plan(schedule=schedule, group="ИС-21", make=["lesson_plan"]),
            lesson_fields(explain="Разбор первой, второй и третьей нормальных форм."),
        ],
        "Подготовь план занятия на завтра для ИС-21",
    )
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == compose.SUGGESTED_PLAN_SYSTEM
    saved = draft(deps, reply.draft_id)
    assert saved.current.title == "План занятия: Нормализация"
    assert "Занятие: 03.12.2026, 10:00–11:30" in saved.current.body
    assert "предложение ассистента" in saved.current.body
    assert "Разбор первой, второй и третьей нормальных форм." in saved.current.body
    assert saved.current.sources == [] and reply.sources == []
    assert render.plan_suggested(DB, "по теме «Нормализация»") in reply.text
    assert "Источники:" not in reply.text


def test_the_grounded_lesson_plan_has_no_label(deps):  # S3
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="JOIN", group="ИС-21", make=["lesson_plan"]),
            lesson_fields(),
        ],
        "Подготовь план занятия по JOIN для ИС-21",
    )
    saved = draft(deps, reply.draft_id)
    assert llm.calls[1][0][0].content == LESSON_PLAN_SYSTEM
    assert saved.current.title == "План занятия: SQL JOIN"
    assert "предложение ассистента" not in saved.current.body
    assert saved.current.sources


# --- the model's deck -----------------------------------------------------------------------------


def test_twenty_slides_are_capped_at_twelve_and_the_reply_says_so(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="индексы PostgreSQL", make=["slides"]),
            deck_reply("Индексы в PostgreSQL", slides=9),
        ],
        "Сделай презентацию на 20 слайдов про индексы в PostgreSQL",
    )
    _, deck = deck_of(deps, reply)
    assert len(deck.slides) == 12
    assert "Слайдов с объяснением: ровно 8" in llm.calls[1][0][1].content
    assert render.slides_capped(20, 12, 12) in reply.text


def test_a_capped_deck_the_model_wrote_short_names_the_cap_and_the_count(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="индексы PostgreSQL", make=["slides"]),
            deck_reply("Индексы в PostgreSQL", slides=6),
        ],
        "Сделай презентацию на 20 слайдов про индексы в PostgreSQL",
    )
    _, deck = deck_of(deps, reply)
    assert len(deck.slides) == 10
    assert render.slides_capped(20, 10, 12) in reply.text
    assert "больше 12 я не делаю. В презентации их 10." in reply.text


def test_a_deck_without_a_named_count_asks_for_three_to_five_slides(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="OWASP", make=["slides"]),
            deck_reply("OWASP Top 10", slides=7),
        ],
        "Сделай презентацию по OWASP",
    )
    _, deck = deck_of(deps, reply)
    assert "Слайдов с объяснением: от 3 до 5" in llm.calls[1][0][1].content
    assert len(deck.slides) == 4 + 5


def test_bad_json_gets_one_repair_request(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            said("Вот презентация: заголовок OWASP"),
            deck_reply("OWASP Top 10"),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    assert len(llm.calls) == 3 and len(reply.files) == 1
    repair = llm.calls[2][0]
    assert repair[0].content == compose.DECK_SYSTEM and repair[-2].role == "assistant"


def test_twice_bad_json_builds_no_deck(deps):  # M5
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            said("не JSON"),
            said('{"title": ""}'),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    assert reply.files == [] and reply.status == "llm_unavailable"
    assert deps.files.list(teacher_id=TEACHER) == []
    assert reply.text == render.DECK_BAD_FORMAT and "недоступна" not in reply.text


def test_a_model_failure_builds_no_deck(deps):
    reply, _ = run(
        deps,
        [plan(schedule="next", search="OWASP Top 10", make=["slides"]), LLMError("timeout")],
        "Сделай презентацию по OWASP Top 10",
    )
    assert reply.files == [] and reply.status == "llm_unavailable"
    assert reply.text.startswith("Модель сейчас недоступна (timeout).")


def test_a_scored_line_of_the_model_deck_is_dropped(deps):
    deck = model_deck("OWASP Top 10")
    deck["practice"] = ["Найдите уязвимость — 5 баллов.", "Исправьте запрос."]
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            said(json.dumps(deck, ensure_ascii=False)),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    _, built = deck_of(deps, reply)
    practice = titles(built).index("Практическое задание")
    assert slide_texts(built.slides[practice]) == ["Исправьте запрос."]
    assert render.DECK_POINTS_REJECTED in reply.text


def test_an_invented_date_on_the_model_deck_builds_no_deck(deps):
    deck = model_deck("OWASP Top 10")
    deck["practice"] = ["Сдайте отчёт до 15.12.2026."]
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            said(json.dumps(deck, ensure_ascii=False)),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    assert reply.files == [] and render.DATE_GUARD_DECK.format(dates="15.12.2026") in reply.text
    assert "Черновик" not in reply.text  # M5: a deck is no draft


def test_sql_injections_without_their_lecture_are_not_a_join_deck(deps):
    # «SQL» is in the JOIN material of both courses, «инъекц» in none: no course is asked,
    # and no JOIN section grounds a deck on SQL injections (I7, I8).
    reply, llm = run(
        deps,
        [plan(schedule="next", search="SQL-инъекции", make=["slides"]), deck_reply("SQL-инъекции")],
        "Сделай презентацию про SQL-инъекции",
    )
    assert render.clarify_course(COURSES) not in reply.text
    assert_suggested_deck(deps, reply, llm, "SQL-инъекции", "про SQL-инъекции", ANY_COURSE)


def test_a_deck_without_a_topic_or_a_lesson_asks_for_the_topic(deps):
    reply, llm = run(deps, [plan(make=["slides"])], "Сделай презентацию")
    assert reply.files == [] and len(llm.calls) == 1
    assert render.DECK_TOPIC_NEEDED in reply.text


# --- a teacher's own lecture on another topic grounds the deck ------------------------------------


OWASP_TITLE = "Лекция 5. Безопасность веб-приложений: OWASP Top 10:2025"


def test_a_lecture_the_teacher_added_grounds_the_deck(deps):
    deps.materials.put_document(
        course_id="db",
        slug="owasp-top-10",
        title=OWASP_TITLE,
        kind="lecture",
        markdown=(FIXTURES / "owasp-top-10.md").read_text(encoding="utf-8"),
    )
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            points_reply(["OWASP публикует рейтинг рисков.", "A05 — внедрение.", "A01 — доступ."]),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    stored, deck = deck_of(deps, reply)
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert titles(deck)[0] == OWASP_TITLE and titles(deck)[-1] == "Источники"
    assert pptx.NOTICE_TITLE not in titles(deck)
    anchors = [s.anchor for s in reply.sources]
    assert anchors and all(anchor.startswith("db/owasp-top-10#") for anchor in anchors)
    assert not any("JOIN" in text for text in all_texts(deck))


# --- offline (no key): what each row gives -------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Сделай презентацию по OWASP Top 10",
        "Сделай презентацию про машинное обучение",
        "Сделай презентацию на 10 слайдов про индексы в PostgreSQL",
        "Сделай презентацию по нормализации для ИС-21",
    ],
    ids=["owasp", "ml", "indexes", "normalization"],
)
def test_offline_a_deck_outside_the_materials_needs_the_model(deps, text):
    reply = ask(offline_agent(), deps, deps.conversations.create(TEACHER), text)
    assert reply.files == [] and deps.files.list(teacher_id=TEACHER) == []
    assert reply.status == "llm_unavailable" and reply.offline is True
    assert "без модели" in reply.text and "«Материалы»" in reply.text
    assert "JOIN" not in reply.text
    assert ("export_presentation", "refused") in steps(reply)


def test_offline_the_reply_quotes_the_request_in_the_teachers_words(deps):
    text = "Сделай презентацию по нормализации для ИС-21"
    reply = ask(offline_agent(), deps, deps.conversations.create(TEACHER), text)
    assert render.deck_needs_model(DB, "по нормализации") in reply.text


def test_offline_a_slang_deck_on_aggregation_is_the_aggregation_deck(deps):
    reply = ask(
        offline_agent(), deps, deps.conversations.create(TEACHER), "сделай презу по агрегации"
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Агрегация, ИС-21.pptx" and reply.offline is True
    assert not any("JOIN" in text for text in all_texts(deck))


def test_offline_a_lesson_plan_for_friday_is_the_friday_lesson(deps):
    reply = ask(
        offline_agent(), deps, deps.conversations.create(TEACHER), "Сделай план занятия на пятницу"
    )
    saved = draft(deps, reply.draft_id)
    assert saved.current.title == "План занятия: Агрегация" and FRIDAY_LESSON in saved.current.body


def test_offline_a_plan_and_slides_on_aggregation_take_the_friday_lesson(deps):
    reply = ask(
        offline_agent(),
        deps,
        deps.conversations.create(TEACHER),
        "Подготовь план занятия по агрегации для ИС-21 и слайды к нему",
    )
    (plan_id, _) = drafts_of(deps)[0]
    assert draft(deps, plan_id).current.title == "План занятия: Агрегация"
    stored, _ = deck_of(deps, reply)
    assert stored.name == "Агрегация, ИС-21.pptx"


def test_offline_a_lesson_plan_outside_the_materials_needs_the_model(deps):
    add_normalization_lesson(deps)
    reply = ask(
        offline_agent(),
        deps,
        deps.conversations.create(TEACHER),
        "Подготовь план занятия на завтра для ИС-21",
    )
    assert drafts_of(deps) == [] and reply.status == "llm_unavailable"
    assert render.plan_needs_model(DB, "по теме «Нормализация»") in reply.text


# --- the PPTX of a model's deck -------------------------------------------------------------------


def suggested_plan(**over):
    fields = {
        "title": "OWASP Top 10",
        "subtitle": "Базы данных, группа ИС-21",
        "goals": ["Цель один.", "Цель два.", "Цель три."],
        "slides": [
            pptx.ExplanationSlide(title="Что такое OWASP", points=["Тезис."], example=CODE),
            pptx.ExplanationSlide(title="Внедрение", points=["Тезис один.", "Тезис два."]),
        ],
        "practice": ["Найдите уязвимость."],
        "notice": ["В материалах курса нет этой темы."],
        **over,
    }
    return pptx.PresentationPlan(**fields)


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_a_model_deck_renders_one_slide_per_explanation_and_the_notice_last(template):
    deck = Presentation(BytesIO(pptx.render_presentation(suggested_plan(), [], "", template)))
    assert titles(deck) == [
        "OWASP Top 10",
        "Цели",
        "Что такое OWASP",
        "Внедрение",
        "Практическое задание",
        pptx.NOTICE_TITLE,
    ]
    (example,) = [s for s in deck.slides[2].shapes if s.has_text_frame and not s.is_placeholder]
    assert example.text_frame.text == CODE
    assert not [s for s in deck.slides[3].shapes if s.has_text_frame and not s.is_placeholder]
    assert slide_texts(deck.slides[-1]) == ["В материалах курса нет этой темы."]


def test_a_plan_needs_an_explanation_or_slides():
    with pytest.raises(ValueError):
        suggested_plan(slides=[])
    assert suggested_plan(slides=[], explanation=["Тезис."]).explanation == ["Тезис."]


def test_the_named_day_helper_reads_dates_and_weekdays():
    from app.agent.turn_creation import named_day

    today = date(2026, 12, 2)
    assert named_day("план занятия на пятницу", today) == date(2026, 12, 4)
    assert named_day("план на завтра", today) == date(2026, 12, 3)
    assert named_day("план занятия в среду", today) == today
    assert named_day("план на 04.12", today) == date(2026, 12, 4)
    assert named_day("план занятия по агрегации", today) is None
    assert named_day("презентация на 10 слайдов", today) is None


# --- fix round 1 ------------------------------------------------------------------------------

OWASP_SLIDES = ["Что такое OWASP Top 10?", "SQL-инъекция", "Слабые пароли", "XSS", "CSRF"]


def raw(index, **over):
    return LLMResponse(**{**RAW[index], **over})


@pytest.mark.parametrize("index", [1, 2])
def test_d1_a_deck_cut_off_at_max_tokens_is_closed_and_needs_no_repair(deps, index):
    # GigaChat under the strict schema wrote the keys in alphabetical order, looped on
    # whitespace after «slides» and was cut off: no «title», no closing brace.
    assert RAW[index]["truncated"] and '"title"' not in RAW[index]["content"].split("slides")[0]
    reply, llm = run(deps, [raw(0), raw(index)], "Сделай презентацию по OWASP Top 10")
    assert len(llm.calls) == 2 and reply.status == "ok"
    stored, deck = deck_of(deps, reply)
    # The title falls back to the topic the teacher asked for.
    assert titles(deck) == ["OWASP Top 10", "Цели", *OWASP_SLIDES, "Практическое задание"] + [
        pptx.NOTICE_TITLE
    ]
    assert stored.name == "OWASP Top 10.pptx"
    # No strict schema for the deck, and a cap that makes a runaway cheap.
    assert llm.response_formats[1] is None
    assert llm.max_tokens[1] == compose.DECK_TOKENS + compose.DECK_SLIDE_TOKENS * 5 <= 2000


def test_d1_the_deck_prompt_asks_for_the_title_first():
    keys = ["title", "goals", "slides", "practice"]
    positions = [compose.DECK_SYSTEM.index(f"- {key}:") for key in keys]
    assert positions[0] == min(positions)


def test_i7_the_materials_searched_are_one_course_or_every_course():
    assert (render.where("Базы данных"), render.where(None)) == (DB, ANY_COURSE)


def test_d2_slang_and_transliteration_have_their_terms():
    from app.sources.text import with_synonyms

    assert with_synonyms(["джоин", "слайд"]) == ["джоин", "слайд", "join"]
    assert with_synonyms(["селект"]) == ["селект", "select"]
    assert with_synonyms(["агрегатн", "функц"]) == ["агрегатн", "функц", "агрегац"]
    assert with_synonyms(["join"]) == ["join"]


@pytest.mark.parametrize(
    ("query", "anchor"),
    [
        ("джоины", "db/lekciya-4#inner-join"),
        ("селект", "db/metodichka#praktika-po-agregacii"),
        ("агрегатные функции", AGGREGATION_ANCHOR),
    ],
)
def test_d2_the_search_finds_the_terms_of_slang(deps, query, anchor):
    hits = deps.materials.search(course_ids=["db"], query=query, limit=20)
    assert anchor in [hit.anchor for hit in hits]


def test_d2_slides_on_joins_are_the_join_deck(deps):
    # The planner gave «джоины слайды презентация» for the course; on main this was the
    # grounded SQL JOIN deck.
    reply, llm = run(deps, [raw(3), points_reply()], "скинь слайды по джоинам")
    stored, deck = deck_of(deps, reply)
    assert stored.name == "SQL JOIN, ИС-21.pptx" and titles(deck)[0] == "SQL JOIN"
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert "db/praktika-4#zadanie" in [s.anchor for s in reply.sources]


def deck_of_reply(content, slides=None, topic="Нормализация"):
    # The same reply twice: an unusable one gets one repair request.
    llm = ScriptedLLM([said(content), said(content)])
    written = compose.deck(
        llm, request="", topic=f"по теме «{topic}»", title=topic, course_title=None, slides=slides
    )
    return written, llm


def test_d3_goals_that_swallowed_the_keys_are_rejected(deps):
    with pytest.raises(LLMError):
        deck_of_reply(RAW[4]["content"])
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            raw(4),
            deck_reply("OWASP Top 10"),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    assert len(llm.calls) == 3 and llm.calls[2][0][-2].role == "assistant"
    _, deck = deck_of(deps, reply)
    assert not {"slides", "title", "points"} & set(slide_texts(deck.slides[1]))


@pytest.mark.parametrize(
    "over",
    [
        {"slides": ["Что такое нормализация", "Первая нормальная форма"]},
        {"slides": [{"points": ["Тезис один.", "Тезис два."]}]},
        {"practice": [["Задание."]]},
        {"goals": ["Объяснить тему.", "slides", "title"]},
        {"goals": ["Объяснить тему.", "Разобрать формы."]},
        {"goals": 3},
    ],
    ids=["slides-strings", "slide-no-title", "practice-nested", "goal-keys", "two-goals", "goals"],
)
def test_d3_a_malformed_deck_is_rejected(over):
    content = json.dumps({**model_deck("Нормализация"), **over}, ensure_ascii=False)
    with pytest.raises(LLMError) as raised:
        deck_of_reply(content)
    assert raised.value.code == "bad_response"


def test_m3_harmless_variants_are_coerced():
    deck = model_deck("**Нормализация**")
    deck["goals"] = "Объяснить **нормальные формы**.\nРазобрать аномалии.\nПрименить к схеме."
    deck["practice"] = "Приведите схему к третьей нормальной форме."
    deck["slides"][0]["example"] = None
    deck["slides"][1]["example"] = ["CREATE TABLE a (", "    id int", ");"]
    written, _ = deck_of_reply(json.dumps(deck, ensure_ascii=False))
    assert written.title == "Нормализация"
    assert written.goals == [
        "Объяснить нормальные формы.",
        "Разобрать аномалии.",
        "Применить к схеме.",
    ]
    assert written.practice == ["Приведите схему к третьей нормальной форме."]
    assert written.slides[0].example == ""
    assert written.slides[1].example == "CREATE TABLE a (\n    id int\n);"


def test_m3_a_missing_title_falls_back_to_the_topic():
    deck = model_deck("x")
    del deck["title"]
    written, _ = deck_of_reply(json.dumps(deck, ensure_ascii=False), topic="Индексы")
    assert written.title == "Индексы"


@pytest.mark.parametrize(
    ("script", "text", "name"),
    [
        (
            [plan(schedule="next", make=["slides"])],
            "Сделай презентацию к сегодняшнему занятию",
            None,
        ),
        (
            [plan(schedule="today", search="презентация сегодняшнее занятие", make=["slides"])],
            "Сделай презентацию к сегодняшнему занятию",
            None,
        ),
        (
            [plan(schedule="next", group="ИС-21", make=["slides"])],
            "Сделай презентацию к пятничной паре для ИС-21",
            "Агрегация, ИС-21.pptx",
        ),
    ],
    ids=["today", "today-search", "friday"],
)
def test_c1_a_day_adjective_names_the_day_not_the_topic(deps, script, text, name):
    reply, llm = run(deps, [*script, points_reply()], text)
    stored, deck = deck_of(deps, reply)
    assert stored.name == (name or "SQL JOIN, ИС-21.pptx")
    assert llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert "Сегодняшн" not in titles(deck)[0] and "Пятничн" not in titles(deck)[0]


def test_c1_a_day_adjective_names_the_lesson_of_a_lesson_plan(deps):
    reply, _ = run(
        deps,
        [plan(schedule="next", group="ИС-21", make=["lesson_plan"]), lesson_fields()],
        "Сделай план занятия к сегодняшней паре для ИС-21",
    )
    saved = draft(deps, reply.draft_id)
    assert (
        saved.current.title == "План занятия: SQL JOIN" and WEDNESDAY_LESSON in saved.current.body
    )


@pytest.mark.parametrize("search", ["", "красивая презентация"], ids=["no-search", "search"])
def test_c1_a_manner_word_is_no_topic(deps, search):
    reply, llm = run(
        deps,
        [plan(schedule="next", search=search, make=["slides"])],
        "Сделай мне красивую презентацию",
    )
    assert reply.files == [] and len(llm.calls) == 1
    assert render.DECK_TOPIC_NEEDED in reply.text


@pytest.mark.parametrize(
    ("text", "search"),
    [
        ("Сделай презентацию про оптимизацию SQL-запросов для ИС-21", "оптимизация SQL-запросов"),
        ("Сделай презентацию про триггеры таблиц SQL для ИС-21", "триггеры таблиц SQL"),
        ("Сделай презентацию про партиционирование для ИС-21", "партиционирование"),
        ("Сделай презентацию про блокировки строк таблиц для ИС-21", "блокировки строк таблиц"),
        ("Сделай презентацию по C# для ИС-21", "C#"),
        ("Сделай презентацию по C++ для ИС-21", ""),
    ],
    ids=["optimization", "triggers", "partitioning", "locks", "csharp", "cpp"],
)
def test_c2_generic_course_words_do_not_ground_a_deck(deps, text, search):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search=search, group="ИС-21", make=["slides"]),
            deck_reply("Тема вне материалов"),
        ],
        text,
    )
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == compose.DECK_SYSTEM
    assert reply.sources == [] and len(reply.files) == 1
    assert "Практика 4" not in reply.text


@pytest.mark.parametrize(
    ("text", "search"),
    [
        ("Сделай презентацию по агрегации, пожалуйста", ""),
        ("Сделай короткую презентацию по агрегации", "короткая презентация агрегация"),
        ("Сделай простую презентацию по агрегации", ""),
        ("Сделай презу про агрегатные функции", "агрегатные функции"),
        ("Сделай презентацию", "агрегатные функции"),
    ],
    ids=["please", "short", "simple", "aggregate-functions", "planner-only"],
)
def test_i1_grounded_topics_are_not_sent_to_the_model(deps, text, search):
    reply, llm = run(
        deps, [plan(schedule="next", search=search, make=["slides"]), points_reply()], text
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Агрегация, ИС-21.pptx" and titles(deck)[0] == "Агрегация"
    assert llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert AGGREGATION_ANCHOR in [s.anchor for s in reply.sources]


def test_i2_a_plan_on_another_topic_than_the_lesson_is_named_after_the_topic(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="агрегация", group="ПИ-22", make=["lesson_plan"]),
            lesson_fields(**AGGREGATION_FIELDS),
        ],
        "Подготовь план занятия по агрегации для ПИ-22",
    )
    saved = draft(deps, reply.draft_id)
    assert saved.current.title == "План занятия по агрегации"
    assert "Тема: SQL JOIN (по расписанию); план — по агрегации, как вы просили." in (
        saved.current.body
    )
    assert "da/praktikum#tema-5-agregaciya-i-svodnye-tablicy" in [
        s.anchor for s in saved.current.sources
    ]
    assert llm.calls[1][0][0].content == LESSON_PLAN_SYSTEM
    assert "Тема 5. Агрегация" in llm.calls[1][0][1].content
    line = "По расписанию у ПИ-22 в среду (02.12.2026) — SQL JOIN; план занятия по агрегации"
    assert f"{line}, как вы просили." in reply.text


def test_i2_a_deck_on_another_topic_than_the_day_s_lesson_keeps_the_topic(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="агрегация", group="ИС-21", make=["slides"]),
            points_reply(),
        ],
        "Сделай презентацию по агрегации на среду для ИС-21",
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Практика по агрегации, ИС-21.pptx"
    assert titles(deck)[0] == "Практика по агрегации"
    assert AGGREGATION_ANCHOR in [s.anchor for s in reply.sources]
    assert (
        "По расписанию у ИС-21 в среду (02.12.2026) — SQL JOIN;"
        " презентация по агрегации, как вы просили." in reply.text
    )


def test_i2_a_weekday_in_the_announcement_does_not_choose_the_deck_s_day(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="JOIN", group="ИС-21", make=["slides", "announcement"]),
            points_reply(),
            said("В пятницу пары не будет."),
        ],
        "Сделай презентацию по JOIN и объявление, что в пятницу пары не будет",
    )
    stored, _ = deck_of(deps, reply)
    assert stored.name == "SQL JOIN, ИС-21.pptx"
    assert "По расписанию" not in reply.text


def test_i3_an_announcement_is_no_topic_of_the_lesson_plan(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", group="ИС-21", make=["lesson_plan", "announcement"]),
            lesson_fields(),
            said("В пятницу пара переносится."),
        ],
        "Подготовь план занятия и объявление: в пятницу пара переносится",
    )
    (plan_id, _), _ = drafts_of(deps)
    saved = draft(deps, plan_id)
    assert (
        saved.current.title == "План занятия: SQL JOIN" and WEDNESDAY_LESSON in saved.current.body
    )


@pytest.mark.parametrize(
    ("text", "day"),
    [
        ("Сделай презентацию по Python 3.12", None),
        ("Сделай презентацию про TLS 1.2 и Python 3.10", None),
        ("Сделай план занятия к сроку 15.12", None),
        ("Сделай план занятия на 04.12", date(2026, 12, 4)),
        ("Сделай план занятия к 04.12", date(2026, 12, 4)),
        ("Сделай план занятия, занятие 04.12.2026", date(2026, 12, 4)),
        ("Сделай план занятия 4 декабря", date(2026, 12, 4)),
    ],
)
def test_i4_a_version_number_is_no_date(text, day):
    assert named_day(text, date(2026, 12, 2)) == day


def test_i4_a_version_number_does_not_stop_a_deck(deps):
    deck = model_deck("Python 3.12")
    deck["slides"][1]["points"] = ["В Python 3.12 улучшены сообщения об ошибках.", "TLS 1.2 и 1.3."]
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="Python 3.12", group="ИС-21", make=["slides"]),
            said(json.dumps(deck, ensure_ascii=False)),
        ],
        "Сделай презентацию про Python 3.12 для ИС-21",
    )
    assert len(reply.files) == 1 and "дату" not in reply.text
    assert "занятий в расписании нет" not in reply.text


def test_i4_a_month_name_date_on_the_deck_stops_it(deps):
    deck = model_deck("OWASP Top 10")
    deck["practice"] = ["Сдайте отчёт до 15 декабря."]
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            said(json.dumps(deck, ensure_ascii=False)),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    assert reply.files == [] and render.DATE_GUARD_DECK.format(dates="15.12.2026") in reply.text


def test_i5_the_notice_quotes_the_searched_topic_not_the_model_s_title(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="нормализация", group="ИС-21", make=["slides"]),
            deck_reply("Реляционная теория и её применение"),
        ],
        "Сделай презентацию по нормализации для ИС-21",
    )
    _, deck = deck_of(deps, reply)
    notice = " ".join(slide_texts(deck.slides[-1]))
    assert render.nothing_on(DB, "по нормализации") in notice
    assert "Реляционная теория" not in notice
    assert render.deck_suggested(DB, "по нормализации") in reply.text


def test_i6_titles_and_points_are_cut_and_code_is_never_wrapped():
    # Longer than the 90 characters at which the code used to be wrapped.
    long_line = (
        "SELECT id, login FROM users WHERE login = %s AND password_hash = %s;" + " -- " + "п" * 20
    )
    deck = model_deck("Нормализация")
    deck["slides"][0]["title"] = "Очень длинный заголовок слайда " * 8
    deck["slides"][0]["points"] = ["Длинный тезис о нормальных формах и аномалиях " * 5]
    deck["slides"][0]["example"] = f"-- Уязвимо\n{long_line}\n-- Безопасно\n{long_line}"
    written, _ = deck_of_reply(json.dumps(deck, ensure_ascii=False))
    first = written.slides[0]
    assert len(first.title) <= 90 and first.title.endswith("…")
    assert len(first.points[0]) <= 160 and first.points[0].endswith("…")
    assert first.example.splitlines() == ["-- Уязвимо", long_line, "-- Безопасно", long_line]


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_i6_a_long_slide_title_is_fitted(template):
    title = "Очень длинный заголовок слайда о нормальных формах, аномалиях и зависимостях в схеме"
    plan_ = suggested_plan(
        slides=[pptx.ExplanationSlide(title=title, points=["Тезис."], example=CODE)]
    )
    deck = Presentation(BytesIO(pptx.render_presentation(plan_, [], "", template)))
    runs = deck.slides[2].shapes.title.text_frame.paragraphs[0].runs
    assert runs and runs[0].text == title
    assert runs[0].font.size is not None and runs[0].font.size.pt < 33


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_i6_a_long_example_keeps_its_first_eight_lines(template):
    code = "\n".join(f"SELECT {n};" for n in range(1, 13))
    plan_ = suggested_plan(
        slides=[pptx.ExplanationSlide(title="Пример", points=["Тезис."], example=code)]
    )
    deck = Presentation(BytesIO(pptx.render_presentation(plan_, [], "", template)))
    (example,) = [s for s in deck.slides[2].shapes if s.has_text_frame and not s.is_placeholder]
    assert example.text_frame.text.splitlines() == [*code.splitlines()[:8], "…"]


def test_i7_a_deck_nobody_attributed_names_no_course(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="машинное обучение", make=["slides"]),
            deck_reply("Машинное обучение"),
        ],
        "Сделай презентацию про машинное обучение",
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Машинное обучение.pptx"
    assert subtitle(deck) == [drafting.MODEL_DECK_LABEL]
    assert not any("Базы данных" in text or "ИС-21" in text for text in all_texts(deck))
    assert "в материалах ваших курсов" in " ".join(slide_texts(deck.slides[-1])).lower()
    assert "Курс:" not in llm.calls[1][0][1].content


@pytest.mark.parametrize(
    ("text", "search"),
    [
        ("Сделай презентацию по Практике 4", "Практика 4"),
        ("Сделай презентацию по лекции 4", "лекция 4"),
        ("Сделай простую презентацию по JOIN", "JOIN"),
        ("Сделай презентацию по JOIN в PostgreSQL", "JOIN PostgreSQL"),
    ],
    ids=["practice-4", "lecture-4", "simple-join", "join-postgresql"],
)
def test_i8_a_topic_of_one_course_s_material_asks_no_course(deps, text, search):
    reply, llm = run(
        deps, [plan(schedule="next", search=search, make=["slides"]), points_reply()], text
    )
    assert render.clarify_course(COURSES) not in reply.text
    stored, _ = deck_of(deps, reply)
    assert stored.name.endswith(", ИС-21.pptx")
    assert llm.calls[1][0][0].content == SLIDES_SYSTEM
    assert reply.sources and all(s.anchor.startswith("db/") for s in reply.sources)


def test_i8_a_named_group_settles_its_course(deps):
    reply, _ = run(
        deps,
        [plan(schedule="next", search="JOIN", make=["slides"]), points_reply()],
        "Сделай презентацию по JOIN для ПИ-22",
    )
    stored, _ = deck_of(deps, reply)
    assert stored.name == "SQL JOIN, ПИ-22.pptx"
    assert all(s.anchor.startswith("da/") for s in reply.sources)


@pytest.mark.parametrize("schedule", ["tomorrow", "next"])
def test_i9_the_planner_s_tomorrow_takes_the_day_path(deps, schedule):
    reply, llm = run(
        deps,
        [plan(schedule=schedule, search="JOIN", make=["lesson_plan"])],
        "Подготовь план занятия на завтра",
    )
    assert render.clarify_course(COURSES) not in reply.text and drafts_of(deps) == []
    assert "На 03.12.2026 занятий в расписании нет" in reply.text
    assert render.LESSON_PLAN_DAY_MISSING in reply.text and len(llm.calls) == 1


def test_i9_the_planner_s_today_takes_the_day_path(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="today", search="JOIN", group="ИС-21", make=["lesson_plan"]),
            lesson_fields(),
        ],
        "Подготовь план занятия на сегодня для ИС-21",
    )
    saved = draft(deps, reply.draft_id)
    assert (
        saved.current.title == "План занятия: SQL JOIN" and WEDNESDAY_LESSON in saved.current.body
    )


def test_m1_an_off_material_plan_keeps_the_teacher_s_preposition_phrase(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="нормализация", group="ИС-21", make=["lesson_plan"]),
            lesson_fields(explain="Разбор нормальных форм."),
        ],
        "Подготовь план занятия по нормализации для ИС-21",
    )
    saved = draft(deps, reply.draft_id)
    assert saved.current.title == "План занятия по нормализации"
    assert llm.calls[1][0][0].content == compose.SUGGESTED_PLAN_SYSTEM
    assert render.plan_suggested(DB, "по нормализации") in reply.text


def test_m1_a_grounded_deck_is_named_after_its_material(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="сортировка", group="ПИ-22", make=["slides"]),
            points_reply(),
        ],
        "Сделай презентацию по сортировке для ПИ-22",
    )
    stored, deck = deck_of(deps, reply)
    assert stored.name == "Тема 3. Фильтрация и сортировка данных, ПИ-22.pptx"
    assert titles(deck)[0] == "Тема 3. Фильтрация и сортировка данных"


def test_m1_course_words_inside_a_topic_are_kept(deps):
    reply, llm = run(
        deps,
        [plan(schedule="next", group="ПИ-22", make=["slides"]), deck_reply("Временные ряды")],
        "Сделай презентацию про анализ временных рядов для ПИ-22",
    )
    assert len(reply.files) == 1
    assert "Тема словами преподавателя: про анализ временных рядов" in llm.calls[1][0][1].content
    assert render.deck_suggested(render.where("Анализ данных"), "про анализ временных рядов") in (
        reply.text
    )


@pytest.mark.parametrize(
    ("text", "day"),
    [
        ("Сделай план занятия на следующую среду", date(2026, 12, 9)),
        ("Сделай план занятия в пятницу следующей недели", date(2026, 12, 11)),
        ("Сделай план занятия на среду", date(2026, 12, 2)),
        ("Сделай план занятия к пятнице", date(2026, 12, 4)),
        ("Сделай презентацию по анализу данных в среде Jupyter", None),
    ],
)
def test_m2_next_week_and_the_jupyter_environment(text, day):
    assert named_day(text, date(2026, 12, 2)) == day


def test_m5_the_deck_date_guard_says_no_draft():
    assert "Черновик" not in render.DATE_GUARD_DECK
    assert "презентаци" in render.DATE_GUARD_DECK.lower()


@pytest.mark.parametrize(
    ("text", "count"),
    [
        ("Сделай презентацию на двадцать пять слайдов про индексы", 25),
        ("Сделай презентацию про индексы, слайдов 8", 8),
        ("Сделай презентацию на 10 слайдов", 10),
        ("Сделай презентацию на десять слайдов", 10),
        ("Сделай презентацию про индексы", None),
    ],
)
def test_m6_compound_and_trailing_slide_counts(text, count):
    assert slides_asked(text) == count


def test_m6_twenty_five_slides_are_capped_at_twelve(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="индексы PostgreSQL", make=["slides"]),
            deck_reply("Индексы в PostgreSQL", slides=9),
        ],
        "Сделай презентацию на двадцать пять слайдов про индексы в PostgreSQL",
    )
    _, deck = deck_of(deps, reply)
    assert len(deck.slides) == 12
    assert "Слайдов с объяснением: ровно 8" in llm.calls[1][0][1].content
    assert render.slides_capped(25, 12, 12) in reply.text


def test_m7_only_points_words_are_scores_on_a_model_deck(deps):
    deck = model_deck("OWASP Top 10")
    deck["practice"] = [
        "Ответьте на 3 из 5 вопросов.",
        "Сравните TLS 1.2/1.3.",
        "Найдите уязвимость — 5 баллов.",
    ]
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", make=["slides"]),
            said(json.dumps(deck, ensure_ascii=False)),
        ],
        "Сделай презентацию по OWASP Top 10",
    )
    _, built = deck_of(deps, reply)
    practice = titles(built).index("Практическое задание")
    assert slide_texts(built.slides[practice]) == deck["practice"][:2]
    assert render.DECK_POINTS_REJECTED in reply.text


def test_m8_the_title_slide_of_a_model_deck_is_labelled(deps):
    reply, _ = run(
        deps,
        [
            plan(schedule="next", search="OWASP Top 10", group="ИС-21", make=["slides"]),
            deck_reply("OWASP Top 10"),
        ],
        "Сделай презентацию по OWASP Top 10 для ИС-21",
    )
    _, deck = deck_of(deps, reply)
    assert subtitle(deck) == ["Базы данных, группа ИС-21", drafting.MODEL_DECK_LABEL]


def test_m8_a_grounded_deck_has_no_label(deps):
    reply, _ = run(
        deps,
        [plan(schedule="next", search="JOIN", group="ИС-21", make=["slides"]), points_reply()],
        "Сделай слайды по JOIN для ИС-21",
    )
    _, deck = deck_of(deps, reply)
    assert subtitle(deck) == ["Базы данных, группа ИС-21"]


def test_m9_explanation_and_total_slide_limits_read_apart():
    assert (compose.DECK_EXPLANATION_MIN, compose.DECK_EXPLANATION_MAX) == (3, 5)
    assert (drafting.DECK_TOTAL_MIN, drafting.DECK_TOTAL_MAX) == (5, 12)
    assert drafting.DECK_TOTAL_MAX - drafting.DECK_FRAME_SLIDES == 8


# --- before the merge: the deadline's weekday, the topic's form, the order of the deck ----------

SUGGESTION = "- Проверьте клиента без заказов."


@pytest.mark.parametrize("deadline", ["04.12.2026 23:59", ""], ids=["planner", "no-planner"])
def test_n2_an_assignment_s_weekday_deadline_does_not_choose_the_plan_s_day(deps, deadline):
    # «Срок к пятнице» is the assignment's; the plan is for the JOIN lesson on Wednesday, not
    # for Friday's aggregation lesson, whether or not the planner set the deadline.
    reply, _ = run(
        deps,
        [
            plan(
                schedule="next",
                search="JOIN",
                group="ИС-21",
                make=["lesson_plan", "assignment"],
                deadline=deadline,
            ),
            lesson_fields(),
            said(SUGGESTION),
        ],
        "Подготовь план занятия и задание по JOIN для ИС-21, срок к пятнице",
    )
    (plan_id, kind), (_, other) = drafts_of(deps)
    assert (kind, other) == ("lesson_plan", "assignment")
    saved = draft(deps, plan_id)
    assert saved.current.title == "План занятия: SQL JOIN"
    assert WEDNESDAY_LESSON in saved.current.body and "По расписанию" not in reply.text


def test_n2_a_weekday_of_the_deadline_names_no_lesson_day():
    today = date(2026, 12, 2)
    assert named_day("Сделай план занятия к пятнице", today, besides=[date(2026, 12, 4)]) is None
    assert named_day("Сделай план занятия к пятнице", today, besides=[date(2026, 12, 3)]) == date(
        2026, 12, 4
    )


@pytest.mark.parametrize(
    ("lesson", "deadline", "day"),
    [
        (
            "Сделай план занятия к пятнице следующей недели",
            "Сдать задание до пятницы следующей недели",
            date(2026, 12, 11),
        ),
        (
            "Сделай план занятия по Python к среде выполнения",
            "Сдать задание к среде выполнения",
            None,
        ),
    ],
    ids=["next-week", "environment"],
)
def test_n2_the_lesson_day_and_the_deadline_read_weekdays_alike(lesson, deadline, day):
    named = named_deadline(deadline, date(2026, 12, 2))
    assert named_day(lesson, date(2026, 12, 2)) == day
    assert (None if named is None else named.at.date()) == day


@pytest.mark.parametrize(
    ("text", "search", "title"),
    [
        ("Сделай презентацию про репликацию", "", "Презентация про репликацию"),
        ("Сделай презентацию про репликацию", "репликация", "Репликация"),
        ("Сделай презентацию по SQL-инъекциям", "", "Презентация по SQL-инъекциям"),
        ("Сделай презентацию по SQL-инъекциям", "SQL-инъекции", "SQL-инъекции"),
    ],
    ids=["about", "about-search", "latin", "latin-search"],
)
def test_n1_a_deck_the_model_left_untitled_is_named_in_the_nominative(deps, text, search, title):
    untitled = model_deck("Тема")
    del untitled["title"]
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search=search, make=["slides"]),
            said(json.dumps(untitled, ensure_ascii=False)),
        ],
        text,
    )
    stored, deck = deck_of(deps, reply)
    assert titles(deck)[0] == title and stored.name == f"{title}.pptx"
    # The model gets the teacher's own words, never an oblique form cut out of them.
    words = text.removeprefix("Сделай презентацию ")
    assert f"Тема словами преподавателя: {words}" in llm.calls[1][0][1].content.splitlines()


def test_n3_the_deck_prompt_asks_for_practice_before_slides():
    keys = ["title", "goals", "practice", "slides"]
    positions = [compose.DECK_SYSTEM.index(f"- {key}:") for key in keys]
    assert positions == sorted(positions)
    assert "Закрой объект сразу после поля slides" in compose.DECK_SYSTEM
    assert compose.DECK_REPAIR_PROMPT.index("practice") < compose.DECK_REPAIR_PROMPT.index("slides")


def test_n3_a_deck_cut_inside_its_slides_keeps_its_practice():
    # In the prompt's order a cut after the first slide drops trailing slides only.
    written = model_deck("Нормализация", slides=5)
    ordered = {key: written[key] for key in ("title", "goals", "practice", "slides")}
    content = json.dumps(ordered, ensure_ascii=False, indent=2)
    first = content.index('"title": "Нормализация: часть 2"')
    names = [slide["title"] for slide in written["slides"]]
    for cut in range(first, len(content)):
        llm = ScriptedLLM([LLMResponse(content=content[:cut] + "\n" * 40, truncated=True)])
        deck = compose.deck(
            llm,
            request="",
            topic="по нормализации",
            title="Нормализация",
            course_title=None,
            slides=5,
        )
        assert deck.practice == written["practice"] and deck.title == "Нормализация"
        assert [slide.title for slide in deck.slides] == names[: len(deck.slides)]


# --- bare string runs and repeated examples ----------------------------------------------------

# Two raw GigaChat replies to «Сделай презентацию про контейнеры Docker для ИС-21»: the first
# wrote goals and practice as runs of bare strings, which is no JSON, and spent the repair
# request; the repair reply repeated one example on every slide.
REAL_REPLY_1 = (
    '{"title": "Контейнеры Docker: что это и зачем нужны", "goals": "1. Объяснить, '
    'что такое контейнеры Docker и как они работают.", "2. Показать, '
    'как контейнеры упрощают развертывание приложений.", '
    '"3. Дать примеры использования контейнеров в базах данных.", '
    '"practice": "1. Создать образ Docker для простого приложения.", '
    '"2. Запустить контейнер и проверить работу приложения.", '
    '"3. Добавить образ базы данных в контейнер.", '
    '"slides": [{"title": "Что такое контейнеры Docker", '
    '"points": ["Контейнеры Docker — изолированные среды для приложений.", '
    '"Они не зависят от окружения хост-системы.", "Легко переносятся между системами."], '
    '"example": "docker run -d --name app nginx"}, {"title": "Как работают контейнеры", '
    '"points": ["Контейнеры используют ядро ОС.", "Они не требуют полной виртуализации.", '
    '"Легко масштабируются."], "example": "docker run -d --name app nginx"}, '
    '{"title": "Преимущества контейнеров", "points": ["Изоляция приложений.", '
    '"Легкость развертывания.", "Переносимость между системами."], '
    '"example": "docker run -d --name app nginx"}]}'
)

REAL_REPLY_2 = (
    '{"title": "Контейнеры Docker для баз данных", "goals": ["Объяснить, '
    'что такое контейнеры Docker и как они работают.", "Показать, '
    'как контейнеры упрощают развертывание приложений.", '
    '"Дать примеры использования контейнеров в базах данных.", "Объяснить, '
    'как контейнеры помогают в управлении базами данных.", '
    '"Дать примеры использования контейнеров для баз данных в реальных проектах."] , '
    '"practice": ["Создать образ Docker для простого приложения.", '
    '"Запустить контейнер и проверить работу приложения.", '
    '"Добавить образ базы данных в контейнер.", '
    '"Настроить взаимодействие между контейнерами.", '
    '"Протестировать работу приложения с базой данных в контейнере."] , '
    '"slides": [{"title": "Что такое контейнеры Docker", '
    '"points": ["Контейнеры Docker — изолированные среды для приложений.", '
    '"Они не зависят от окружения хост-системы.", "Легко переносятся между системами."], '
    '"example": "docker run -d --name app nginx"}, {"title": "Как работают контейнеры", '
    '"points": ["Контейнеры используют ядро ОС.", "Они не требуют полной виртуализации.", '
    '"Легко масштабируются."], "example": "docker run -d --name app nginx"}, '
    '{"title": "Преимущества контейнеров", "points": ["Изоляция приложений.", '
    '"Легкость развертывования.", "Переносимость между системами."], '
    '"example": "docker run -d --name app nginx"}]}'
)
DOCKER_RUN = "docker run -d --name app nginx"
DOCKER_SLIDES = [
    "Что такое контейнеры Docker",
    "Как работают контейнеры",
    "Преимущества контейнеров",
]


def test_a_deck_whose_lists_are_runs_of_bare_strings_needs_no_repair():
    written, llm = deck_of_reply(REAL_REPLY_1, topic="Контейнеры Docker")
    assert len(llm.calls) == 1
    assert written.title == "Контейнеры Docker: что это и зачем нужны"
    # The list marks «1. » are dropped.
    assert written.goals == [
        "Объяснить, что такое контейнеры Docker и как они работают.",
        "Показать, как контейнеры упрощают развертывание приложений.",
        "Дать примеры использования контейнеров в базах данных.",
    ]
    assert written.practice == [
        "Создать образ Docker для простого приложения.",
        "Запустить контейнер и проверить работу приложения.",
        "Добавить образ базы данных в контейнер.",
    ]
    assert [slide.title for slide in written.slides] == DOCKER_SLIDES
    assert [slide.example for slide in written.slides] == [DOCKER_RUN, "", ""]


def test_an_example_repeated_on_later_slides_stays_on_the_first_only():
    written, llm = deck_of_reply(REAL_REPLY_2, topic="Контейнеры Docker")
    assert len(llm.calls) == 1
    assert [slide.title for slide in written.slides] == DOCKER_SLIDES
    assert [slide.example for slide in written.slides] == [DOCKER_RUN, "", ""]
    assert len(written.goals) == compose.DECK_GOALS and len(written.practice) == 5


def test_a_repeated_example_is_compared_without_case_and_spacing():
    deck = model_deck("Индексы", slides=4)
    deck["slides"][1]["example"] = "  create index orders_customer_idx ON orders (customer_id);\n"
    deck["slides"][2]["example"] = "SELECT 1;"
    deck["slides"][3]["example"] = "select  1;"
    written, _ = deck_of_reply(json.dumps(deck, ensure_ascii=False))
    assert [slide.example for slide in written.slides] == [CODE, "", "SELECT 1;", ""]


BARE_GOALS = [
    'Объяснить: что такое "аномалия", и зачем.',
    "Разобрать формы, по порядку.",
    "Применить: к схеме.",
]
BARE_PRACTICE = ["Приведите схему, к 3НФ.", 'Сдайте "схему": одну.']
BARE_SLIDES = ["Форма 1", "Форма 2", "Форма 3"]


def bare_deck():
    """A deck whose goals, practice and points are runs of bare strings, with escaped quotes,
    commas and colons inside the strings."""
    slides = ", ".join(
        f'{{"title": "Форма {n}", "points": "Тезис: {n}, первый.", "Тезис \\"{n}\\", второй.",'
        f' "example": "SELECT {n};"}}'
        for n in (1, 2, 3)
    )
    return (
        '{"title": "Нормализация", "goals": "1. Объяснить: что такое \\"аномалия\\", и зачем.",'
        ' "2. Разобрать формы, по порядку.", "3. Применить: к схеме.",'
        ' "practice": "1. Приведите схему, к 3НФ.", "2. Сдайте \\"схему\\": одну.",'
        f' "slides": [{slides}]}}'
    )


def test_a_bare_run_keeps_quotes_commas_and_colons_inside_its_strings():
    written, llm = deck_of_reply(bare_deck())
    assert len(llm.calls) == 1
    assert written.goals == BARE_GOALS and written.practice == BARE_PRACTICE
    assert [slide.title for slide in written.slides] == BARE_SLIDES
    assert written.slides[0].points == ["Тезис: 1, первый.", 'Тезис "1", второй.']
    assert [slide.example for slide in written.slides] == ["SELECT 1;", "SELECT 2;", "SELECT 3;"]


def test_a_bare_run_can_close_its_object():
    content = (
        '{"title": "Нормализация", "goals": ["Объяснить формы.", "Разобрать аномалии.",'
        ' "Применить к схеме."], "slides": [{"title": "Форма 1", "example": "",'
        ' "points": "Тезис один.", "Тезис: два."}], "practice": "Приведите схему.", "Сдайте её."}'
    )
    written, llm = deck_of_reply(content)
    assert len(llm.calls) == 1
    assert written.slides[0].points == ["Тезис один.", "Тезис: два."]
    assert written.practice == ["Приведите схему.", "Сдайте её."]


def test_a_single_bare_string_stays_a_string():
    content = bare_deck().replace(
        '"practice": "1. Приведите схему, к 3НФ.", "2. Сдайте \\"схему\\": одну."',
        '"practice": "Приведите схему к 3НФ. Сдайте схему."',
    )
    assert content != bare_deck()
    written, _ = deck_of_reply(content)
    # Split at its sentences, as a single string always was; a one-item list would be one line.
    assert written.practice == ["Приведите схему к 3НФ.", "Сдайте схему."]


def deck_of_cut(content):
    """The deck of a reply cut off at max_tokens; a reply that is no deck gets one repair."""
    cut_off = LLMResponse(content=content, truncated=True)
    llm = ScriptedLLM([cut_off, cut_off])
    written = compose.deck(
        llm, request="", topic="по нормализации", title="Нормализация", course_title=None, slides=3
    )
    return written, llm


def test_a_deck_cut_off_after_its_bare_runs_is_closed_and_needs_no_repair():
    content = bare_deck()
    points = ["Тезис: 1, первый.", 'Тезис "1", второй.']
    # Cut before the first point of the first slide is complete, there is no slide yet.
    usable = content.index('"Тезис: 1, первый."') + len('"Тезис: 1, первый."')
    for cut in range(content.index('"slides"'), len(content)):
        if cut < usable:
            with pytest.raises(LLMError):
                deck_of_cut(content[:cut] + "\n" * 40)
            continue
        deck, llm = deck_of_cut(content[:cut] + "\n" * 40)
        assert len(llm.calls) == 1
        assert deck.goals == BARE_GOALS and deck.practice == BARE_PRACTICE
        assert [slide.title for slide in deck.slides] == BARE_SLIDES[: len(deck.slides)]
        assert deck.slides[0].points == points[: len(deck.slides[0].points)]


def test_a_key_cut_before_its_colon_ends_a_bare_run():
    content = (
        '{"title": "T", "goals": ["a.", "b.", "c."], "practice": ["d.", "e."],'
        ' "slides": [{"title": "S1", "points": "p1.", "p2.", "example"' + "\n" * 20
    )
    deck, llm = deck_of_cut(content)
    assert len(llm.calls) == 1
    assert [(slide.title, slide.points) for slide in deck.slides] == [("S1", ["p1.", "p2."])]


@pytest.mark.parametrize("dots", ["…", "..."])
def test_placeholders_copied_from_the_shape_are_no_content(dots):
    deck = model_deck(dots)
    deck["slides"][0]["points"].insert(1, dots)
    deck["slides"][1]["example"] = "…"
    deck["slides"][2]["example"] = "..."
    written, llm = deck_of_reply(json.dumps(deck, ensure_ascii=False), topic="Индексы")
    assert len(llm.calls) == 1
    # The title falls back to the topic; a placeholder point or example is dropped.
    assert written.title == "Индексы"
    assert written.slides[0].points == ["Первый тезис части 1.", "Второй тезис части 1."]
    assert [slide.example for slide in written.slides] == [CODE, "", ""]


def test_a_slide_titled_with_a_placeholder_is_malformed():
    deck = model_deck("Индексы")
    deck["slides"][1]["title"] = "…"
    with pytest.raises(LLMError) as raised:
        deck_of_reply(json.dumps(deck, ensure_ascii=False))
    assert raised.value.code == "bad_response"


def test_the_deck_prompt_shows_the_shape_of_the_object():
    shape = json.loads(compose.DECK_SHAPE)
    assert list(shape) == ["title", "goals", "practice", "slides"]
    assert len(shape["goals"]) == compose.DECK_GOALS and isinstance(shape["practice"], list)
    assert list(shape["slides"][0]) == ["title", "points", "example"]
    rules = compose.DECK_RULES
    assert rules.index(compose.DECK_SHAPE) < rules.index("Закрой объект сразу после поля slides")
    assert compose.DECK_SHAPE in compose.DECK_REPAIR_PROMPT
