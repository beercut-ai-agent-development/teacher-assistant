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

from app.agent import compose, render
from app.agent.compose import LESSON_PLAN_SYSTEM, SLIDES_SYSTEM
from app.agent.offline import OfflineLLM
from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.export import pptx
from app.llm.client import LLMError
from tests.helpers import ask, lesson_fields, make_agent, plan, said

TEACHER = "teacher-demo"
COURSES = [{"id": "da", "title": "Анализ данных"}, {"id": "db", "title": "Базы данных"}]
FIXTURES = Path(__file__).with_name("fixtures")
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


def run(deps, script, text):
    agent, llm = make_agent(script)
    reply = ask(agent, deps, deps.conversations.create(TEACHER), text)
    return reply, llm


def offline_agent():
    return Agent(llm=OfflineLLM(), registry=build_registry())


def assert_suggested_deck(deps, reply, llm, title, course="Базы данных"):
    """A deck the model wrote: labelled on its last slide and in the reply, no sources."""
    stored, deck = deck_of(deps, reply)
    assert len(llm.calls) == 2 and llm.calls[1][0][0].content == compose.DECK_SYSTEM
    assert titles(deck)[0] == title and titles(deck)[1] == "Цели"
    assert titles(deck)[-2:] == ["Практическое задание", pptx.NOTICE_TITLE]
    assert "Источники" not in titles(deck)
    notice = " ".join(slide_texts(deck.slides[-1]))
    assert f"нет темы «{title}»" in notice and "предложение ассистента" in notice
    assert "Проверьте" in notice
    assert render.deck_suggested(course, title) in reply.text and "«Материалы»" in reply.text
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
    stored, deck = assert_suggested_deck(deps, reply, llm, "OWASP Top 10")
    assert stored.name == "OWASP Top 10, ИС-21.pptx"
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
    assert reply.text.startswith("Презентация готова: OWASP Top 10, ИС-21.pptx, слайдов: 7.")
    user = llm.calls[1][0][1].content
    assert "OWASP Top 10" in user and "Практика 4" not in user and "Критерии" not in user


def test_a_deck_on_machine_learning_is_written_by_the_model(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="машинное обучение", make=["slides"]),
            deck_reply("Машинное обучение"),
        ],
        "Сделай презентацию про машинное обучение",
    )
    stored, _ = assert_suggested_deck(deps, reply, llm, "Машинное обучение")
    assert stored.name == "Машинное обучение, ИС-21.pptx"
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
    stored, deck = assert_suggested_deck(deps, reply, llm, "Индексы в PostgreSQL")
    assert len(deck.slides) == 10
    assert "Слайдов с объяснением: ровно 6" in llm.calls[1][0][1].content
    assert reply.text.startswith(
        "Презентация готова: Индексы в PostgreSQL, ИС-21.pptx, слайдов: 10."
    )


def test_a_deck_on_normalization_for_a_group_names_the_group(deps):
    reply, llm = run(
        deps,
        [
            plan(schedule="next", search="нормализация", group="ИС-21", make=["slides"]),
            deck_reply("Нормализация баз данных"),
        ],
        "Сделай презентацию по нормализации для ИС-21",
    )
    stored, deck = assert_suggested_deck(deps, reply, llm, "Нормализация баз данных")
    assert stored.name == "Нормализация баз данных, ИС-21.pptx"
    assert deck.slides[0].placeholders[1].text == "Базы данных, группа ИС-21"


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
    assert render.plan_suggested("Базы данных", "Нормализация") in reply.text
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


def test_twice_bad_json_builds_no_deck(deps):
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
    assert reply.files == [] and render.DATE_GUARD_DRAFT.format(dates="15.12.2026") in reply.text


def test_sql_injections_without_their_lecture_are_not_a_join_deck(deps):
    # «SQL» is in the JOIN material of both courses: the course is asked, and the JOIN
    # sections of the course named do not ground a deck on SQL injections.
    agent, llm = make_agent(
        [
            plan(schedule="next", search="SQL-инъекции", make=["slides"]),
            deck_reply("SQL-инъекции"),
        ]
    )
    cid = deps.conversations.create(TEACHER)
    asked = ask(agent, deps, cid, "Сделай презентацию про SQL-инъекции")
    assert asked.text == render.clarify_course(COURSES) and asked.files == []
    reply = ask(agent, deps, cid, "Базы данных")
    assert_suggested_deck(deps, reply, llm, "SQL-инъекции")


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
    assert render.deck_needs_model("Базы данных", "нормализации") in reply.text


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
    assert render.plan_needs_model("Базы данных", "Нормализация") in reply.text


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
