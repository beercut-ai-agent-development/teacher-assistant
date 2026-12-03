"""«Проверь работу» without an attached work, and a work pasted into the message itself.

The real run: «Проверь работы по практике 4 у ИС-21» got `edit=True` from the planner and the
reply «Текущего черновика нет…», which says nothing about checking a work.
"""

from app.agent import render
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
    reply = ask(agent, deps, cid, "Поставь срок до пятницы и проверь работы")
    assert steps(reply) == [("update_draft", "ok")]
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.version == 2 and saved.body == "Два запроса"
    assert render.REVIEW_HOW_TO_ATTACH not in reply.text
