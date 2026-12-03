"""«Проверь работу» without an attached work, and a work pasted into the message itself.

The real run: «Проверь работы по практике 4 у ИС-21» got `edit=True` from the planner and the
reply «Текущего черновика нет…», which says nothing about checking a work.
"""

import pytest

from app.agent import render
from app.agent.turn_review import asks_review, pasted_work
from tests.helpers import ask, make_agent, plan, said
from tests.test_agent import (
    COMMENT,
    CRITERIA_ANCHOR,
    PARTIAL_SQL,
    S10_TEXT,
    TASK_ANCHOR,
    TEACHER,
    current_draft,
    drafts_of,
    line_reply,
    review_turn,
    s10_plan,
    steps,
)

REAL_TEXT = "Проверь работы по практике 4 у ИС-21"


def criteria_text(deps):
    return deps.materials.get_section(CRITERIA_ANCHOR).text


def test_a_review_request_without_a_work_says_how_to_attach_one(deps):  # the real run
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, llm = make_agent([plan(edit=True, group="ИС-21")])
    reply = ask(agent, deps, cid, REAL_TEXT)
    assert reply.text.startswith(render.REVIEW_HOW_TO_ATTACH)
    assert "«Прикрепить работу»" in reply.text
    assert criteria_text(deps) in reply.text and "[1]" in reply.text
    assert [s.anchor for s in reply.sources] == [CRITERIA_ANCHOR]
    assert reply.text.endswith(
        "Источники:\n[1] Практика 4. Соединения таблиц (JOIN) — Критерии и шкала"
    )
    assert steps(reply) == [("search_course", "ok")] and len(llm.calls) == 1
    # The current draft is not touched.
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1
    assert reply.drafts == [] and render.NO_DRAFT not in reply.text


def test_without_a_draft_the_reply_is_the_same(deps):
    agent, _ = make_agent([plan(edit=True, search="практика 4", group="ИС-21")])
    reply = ask(agent, deps, deps.conversations.create(TEACHER), REAL_TEXT)
    assert reply.text.startswith(render.REVIEW_HOW_TO_ATTACH)
    assert criteria_text(deps) in reply.text and render.NO_DRAFT not in reply.text


def test_a_request_that_names_no_work_gets_only_how_to_attach(deps):
    agent, _ = make_agent([plan(edit=True)])
    reply = ask(agent, deps, deps.conversations.create(TEACHER), "Проверь работу студента")
    assert reply.text == render.REVIEW_HOW_TO_ATTACH and reply.trace == []


def test_criteria_not_found_are_named(deps):
    agent, _ = make_agent([plan(search="история искусств")])
    reply = ask(
        agent, deps, deps.conversations.create(TEACHER), "Проверь работы по истории искусств"
    )
    assert reply.text.startswith(render.REVIEW_HOW_TO_ATTACH)
    assert "ничего не найдено" in reply.text and reply.sources == []


def test_an_attached_work_is_still_reviewed(deps):  # S10
    reply, _, _ = review_turn(deps, [s10_plan(edit=True), said(COMMENT)])
    assert steps(reply) == [("search_course", "ok"), ("review_submission", "ok")]
    assert reply.review.points == 3 and render.REVIEW_HOW_TO_ATTACH not in reply.text


def test_a_pending_work_is_reviewed_even_if_the_planner_says_edit(deps):
    reply, _, cid = review_turn(deps, [plan()], text="Проверь работу")
    assert reply.text == render.REVIEW_NEEDS_ASSIGNMENT
    agent, _ = make_agent([plan(edit=True, search="Практика 4", group="ИС-21"), said(COMMENT)])
    finished = ask(agent, deps, cid, "Проверь её по практике 4 для ИС-21")
    assert steps(finished) == [("search_course", "ok"), ("review_submission", "ok")]
    assert finished.review.points == 3


def test_a_work_pasted_into_the_message_is_reviewed(deps):
    agent, llm = make_agent([s10_plan(), said(COMMENT)])
    cid = deps.conversations.create(TEACHER)
    reply = ask(agent, deps, cid, f"{S10_TEXT}:\n{PARTIAL_SQL}")
    assert steps(reply) == [("search_course", "ok"), ("review_submission", "ok")]
    assert reply.review.points == 3
    (work,) = deps.submissions.list(teacher_id=TEACHER)
    assert work.name == "Работа из сообщения" and reply.review.submission_id == work.id
    saved = deps.submissions.get(submission_id=work.id, teacher_id=TEACHER).text
    assert saved == PARTIAL_SQL.strip()
    assert [s.anchor for s in reply.sources] == [TASK_ANCHOR, CRITERIA_ANCHOR]
    # The planner gets the teacher's words only, as for an attached work.
    planner = llm.calls[0][0]
    assert planner[-1].content == f"Сообщение: {S10_TEXT}"
    assert not any("customer_id" in m.content for m in planner)


def test_a_work_pasted_after_a_colon_waits_for_its_assignment(deps):
    agent, _ = make_agent([plan(), plan(search="Практика 4", course="Базы данных"), said(COMMENT)])
    cid = deps.conversations.create(TEACHER)
    reply = ask(agent, deps, cid, f"Проверь: {PARTIAL_SQL}")
    assert reply.text == render.REVIEW_NEEDS_ASSIGNMENT and drafts_of(deps) == []
    assert "pending_submission_id" in deps.conversations.get_state(cid)
    finished = ask(agent, deps, cid, "Практика 4, базы данных")
    assert steps(finished) == [("search_course", "ok"), ("review_submission", "ok")]
    assert finished.review.points == 3


def test_a_question_with_sql_is_not_a_pasted_work(deps):
    agent, _ = make_agent([plan(search="LEFT JOIN"), said("LEFT JOIN сохраняет строки [1].")])
    reply = ask(
        agent,
        deps,
        deps.conversations.create(TEACHER),
        "Что вернёт запрос SELECT * FROM customers LEFT JOIN orders?",
    )
    assert deps.submissions.list(teacher_id=TEACHER) == [] and reply.review is None


def test_a_deadline_asked_with_the_review_is_still_set(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(edit=True, deadline="04.12.2026 23:59")])
    reply = ask(agent, deps, cid, "Проверь работы и поставь срок до пятницы")
    assert steps(reply) == [("update_draft", "ok")]
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.version == 2 and saved.body == "Два запроса"
    assert render.REVIEW_HOW_TO_ATTACH not in reply.text


# --- review round 1 ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Замени «проверьте работу» на «сдайте работу»",
        "Добавь в задание: перед сдачей проверьте работу",
        "Проверь расписание практических работ на неделю",
        "Проверь черновик практической работы",
        "Проверь формулировку контрольной работы",
        "Проверь текст лабораторной работы",
        "Проверь срок сдачи работы",
        "Студенты, проверьте работу перед сдачей",  # not the teacher's own imperative
        "Проверь черновик и исправь опечатку",
    ],
)
def test_not_a_request_to_check_a_student_work(text):  # I2, I3
    assert not asks_review(text) and not asks_review(text, work_waiting=True)


@pytest.mark.parametrize(
    "text",
    [
        "Проверь работы по практике 4 у ИС-21",
        "Пожалуйста, проверьте решения ИС-21",
        "Можете проверить работу студента?",
    ],
)
def test_a_request_to_check_a_student_work(text):
    assert asks_review(text)


def test_a_replacement_that_quotes_a_review_phrase_is_applied(deps):  # I2
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, body="Перед сдачей проверьте работу.")
    agent, _ = make_agent([plan(edit=True)])
    reply = ask(agent, deps, cid, "Замени «проверьте работу» на «сдайте работу»")
    assert steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.body == "Перед сдачей сдайте работу."


def test_an_addition_about_checking_the_work_is_applied(deps):  # I2
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(edit=True), said("Перед сдачей проверьте работу.")])
    reply = ask(agent, deps, cid, "Добавь в задание: перед сдачей проверьте работу")
    assert steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.body.endswith("Перед сдачей проверьте работу.")


def test_a_schedule_request_with_a_review_verb_keeps_the_schedule(deps):  # I2
    agent, _ = make_agent(
        [plan(schedule="week", search="практические работы"), said("Практика 4 в пятницу [1].")]
    )
    reply = ask(
        agent,
        deps,
        deps.conversations.create(TEACHER),
        "Проверь расписание практических работ на неделю",
    )
    assert steps(reply)[0] == ("get_schedule", "ok")
    assert render.REVIEW_HOW_TO_ATTACH not in reply.text


def test_an_edit_of_the_draft_with_a_work_waiting_is_an_edit(deps):  # I3
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    reply, _, _ = review_turn(deps, [plan()], text="Проверь работу", cid=cid)
    assert reply.text == render.REVIEW_NEEDS_ASSIGNMENT
    agent, _ = make_agent([plan(edit=True), said(line_reply(1, "Два запроса JOIN"))])
    edited = ask(agent, deps, cid, "Проверь черновик и исправь опечатку")
    assert steps(edited) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.version == 2 and current.body == "Два запроса JOIN"


def test_the_teacher_s_own_sql_in_a_question_is_not_a_work(deps):  # I4
    agent, _ = make_agent([plan(search="SELECT запрос"), said("Запрос вернёт имена [1].")])
    reply = ask(
        agent,
        deps,
        deps.conversations.create(TEACHER),
        "Проверь, что вернёт запрос: SELECT name FROM customers",
    )
    assert deps.submissions.list(teacher_id=TEACHER) == [] and reply.review is None


def test_an_addition_with_sql_after_a_colon_is_an_addition(deps):  # I4
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(edit=True), said("Пример: SELECT * FROM orders;")])
    reply = ask(agent, deps, cid, "Добавь в задание пример и проверь его:\nSELECT * FROM orders")
    assert deps.submissions.list(teacher_id=TEACHER) == []
    assert steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.body.endswith("Пример: SELECT * FROM orders;")


def test_a_pasted_work_never_reaches_a_later_planner(deps):  # I4: prompt injection
    agent, llm = make_agent([s10_plan(), said(COMMENT), plan(), said("Готово.")])
    cid = deps.conversations.create(TEACHER)
    ask(agent, deps, cid, f"{S10_TEXT}:\n{PARTIAL_SQL}")
    assert not any("customer_id" in text for text in deps.conversations.user_texts(cid))
    ask(agent, deps, cid, "Спасибо")
    later = llm.calls[2][0]
    assert not any("customer_id" in m.content for m in later)


def test_a_review_request_takes_the_course_chosen_in_the_client(deps):
    agent, _ = make_agent([plan(edit=True, search="практика 4")])
    cid = deps.conversations.create(TEACHER)
    reply = ask(agent, deps, cid, "Проверь работы по практике 4", course_id="db")
    chosen = render.course_selected("Базы данных")
    assert reply.text.startswith(f"{chosen}\n\n{render.REVIEW_HOW_TO_ATTACH}")


# --- review round 2 ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Добрый день! Проверь работы по практике 4 у ИС-21",  # N2: a greeting first
        "Привет! Проверь работу Петрова",
        "Здравствуйте, проверьте решения ИС-21",
        "А теперь проверь работу Иванова",
        "Теперь проверь работы ИС-21",
        "Ещё проверь работу Сидорова",
        "Проверь исправленную работу Петрова",  # N2: a participle is no edit
        "Проверь работу Иванова, он добавил LEFT JOIN",  # N2: a past form is no edit
    ],
)
def test_a_greeting_or_a_participle_does_not_hide_a_review_request(text):
    assert asks_review(text)


def test_a_greeting_before_a_review_request_leaves_the_draft_alone(deps):  # N2
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent(
        [plan(edit=True, search="практика 4", group="ИС-21"), said(line_reply(1, "Проверка."))]
    )
    reply = ask(agent, deps, cid, f"Добрый день! {REAL_TEXT}")
    assert reply.text.startswith(render.REVIEW_HOW_TO_ATTACH)
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


@pytest.mark.parametrize(
    ("text", "asked"),
    [
        ("Привет! Проверь работу:\nSELECT 1;", "Привет! Проверь работу"),  # N9
        ("Проверь Иванова:\nSELECT 1;", "Проверь Иванова"),  # N9: a surname after the verb
    ],
)
def test_a_greeting_or_a_surname_before_a_pasted_work(text, asked):
    assert pasted_work(text) == (asked, "SELECT 1;")


def test_the_history_marks_a_pasted_work_without_its_text(deps):  # N8
    agent, _ = make_agent([s10_plan(), said(COMMENT)])
    cid = deps.conversations.create(TEACHER)
    ask(agent, deps, cid, f"{S10_TEXT}:\n{PARTIAL_SQL}")
    assert deps.conversations.user_texts(cid) == [
        f"{S10_TEXT}\n[приложена работа студента, 3 строки]"
    ]


# --- review round 3 ---------------------------------------------------------------------------

ANNOUNCEMENT_EDIT = "Напиши в объявлении: Студенты! Проверьте работу перед сдачей"


@pytest.mark.parametrize(
    "text",
    [
        ANNOUNCEMENT_EDIT,  # R1: a first sentence that asks to write is no opening
        "Укажи в задании. Проверьте решение на базе shop",
        "Сформулируй последнюю строку так: Внимание! Проверьте работу перед сдачей",
        "Объявление для ИС-21\nПроверьте работы перед сдачей",
        "Сделай текст таким. Студенты! Проверьте работы, срок до пятницы.",
        "Студенты! Проверьте работу перед сдачей",
    ],
)
def test_a_sentence_for_the_students_is_no_review_request(text):
    assert not asks_review(text) and not asks_review(text, work_waiting=True)


@pytest.mark.parametrize(
    "text",
    [
        "Спасибо. А теперь проверь решения ИС-21",
        "Добрый день, коллеги! Оцените работы ИС-21",
        "Можешь проверять работы? Проверь работу Иванова",
        "Привет\nПроверь работу Петрова",
    ],
)
def test_a_greeting_or_a_question_may_open_a_review_request(text):  # R1
    assert asks_review(text)


def test_an_edit_that_quotes_a_review_phrase_is_applied(deps):  # R1
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent(
        [plan(edit=True), said(line_reply(1, "Студенты! Проверьте работу перед сдачей."))]
    )
    reply = ask(agent, deps, cid, ANNOUNCEMENT_EDIT)
    assert steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.body == "Студенты! Проверьте работу перед сдачей."


def test_an_edit_set_aside_for_a_review_is_named(deps):  # R1: never silently
    cid = deps.conversations.create(TEACHER)
    current_draft(deps, cid)
    agent, _ = make_agent([plan(edit=True, deadline="04.12.2026 23:59")])
    reply = ask(agent, deps, cid, "Проверь работы и поставь срок до пятницы")
    assert steps(reply) == [("update_draft", "ok")]
    assert reply.text.index("Черновик обновлён") < reply.text.index(render.REVIEW_EDIT_SET_ASIDE)


def test_a_review_request_with_a_draft_open_says_the_text_is_unchanged(deps):  # R1
    cid = deps.conversations.create(TEACHER)
    current_draft(deps, cid)
    agent, _ = make_agent([plan(edit=True, group="ИС-21")])
    reply = ask(agent, deps, cid, REAL_TEXT)
    assert reply.text.startswith(f"{render.REVIEW_HOW_TO_ATTACH}\n\n{render.REVIEW_EDIT_SET_ASIDE}")


@pytest.mark.parametrize(
    "text",
    [
        "Проверь Мой запрос:\nSELECT 1",  # R4: no surname
        "Проверь Вот это:\nselect 1",
        "Проверь Синтаксис:\nSELECT 1",
        "Проверь Иванова, мой запрос:\nSELECT 1",  # the teacher's own query, a surname or not
    ],
)
def test_a_capitalised_word_is_no_student(text):
    assert pasted_work(text) is None


@pytest.mark.parametrize("name", ["Иванова", "Петровой", "Smith"])
def test_a_surname_before_a_pasted_work(name):  # R4
    assert pasted_work(f"Проверь {name}:\nSELECT 1") == (f"Проверь {name}", "SELECT 1")


# --- review round 4 ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Проверь Иванову:\nSELECT 1",  # I1: a female student, in the accusative
        "Проверь Петрову из ИС-21:\nSELECT 1",
        "Проверь Петрова из ИС-21, его запрос:\nSELECT 1",  # M5: only «мой запрос» is mine
    ],
)
def test_a_student_named_before_a_pasted_work(text):
    asked, work = pasted_work(text)
    assert work == "SELECT 1" and asked == text.split(":")[0]


def test_a_pasted_work_of_a_female_student_is_reviewed(deps):  # I1
    agent, _ = make_agent([s10_plan(), said(COMMENT)])
    cid = deps.conversations.create(TEACHER)
    reply = ask(agent, deps, cid, f"Проверь Иванову из ИС-21:\n{PARTIAL_SQL}")
    assert steps(reply) == [("search_course", "ok"), ("review_submission", "ok")]
    assert not any("customer_id" in text for text in deps.conversations.user_texts(cid))


def test_a_question_about_who_did_the_work_may_open_a_review_request():  # M3
    assert asks_review("Сделал ли кто-нибудь практику 4? Проверь работы ИС-21")
