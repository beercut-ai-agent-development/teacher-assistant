"""Deadlines the teacher names relative to today: «до пятницы», «через неделю», «к 15.12».

The demo clock is Wednesday 02.12.2026 08:00 Asia/Yakutsk.
"""

from datetime import date, datetime

import pytest

from app.agent import render
from app.agent.deps import build_deps
from app.agent.grounding import ground_deadline, named_deadline
from app.agent.offline import OfflineLLM
from app.agent.orchestrator import Agent
from app.agent.tools import build_registry
from app.clock import TZ, FixedClock
from tests.helpers import ask, make_agent, plan, said
from tests.test_agent import SUGGESTION, TEACHER, current_draft, steps

TODAY = date(2026, 12, 2)  # a Wednesday
FRIDAY = date(2026, 12, 4)
DEADLINE = datetime(2026, 12, 6, 18, 0, tzinfo=TZ)


def at(text):
    return datetime.strptime(text, "%d.%m.%Y %H:%M").replace(tzinfo=TZ)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Сделай задание по JOIN для ИС-21 со сроком до пятницы", "04.12.2026 23:59"),
        ("Поставь срок до пятницы", "04.12.2026 23:59"),
        ("Перенеси срок на среду", "09.12.2026 23:59"),
        ("Перенеси срок с пятницы на понедельник", "07.12.2026 23:59"),
        ("Задание к среде", "09.12.2026 23:59"),
        ("Сдать к четвергу", "03.12.2026 23:59"),
        ("Срок не позднее субботы", "05.12.2026 23:59"),
        ("Срок: пятница", "04.12.2026 23:59"),
        ("до завтра", "03.12.2026 23:59"),
        ("до послезавтра", "04.12.2026 23:59"),
        ("Срок завтра в 12:00", "03.12.2026 12:00"),
        ("Срок сегодня 23:00", "02.12.2026 23:00"),
        ("до конца недели", "06.12.2026 23:59"),
        ("к концу недели", "06.12.2026 23:59"),
        ("через неделю", "09.12.2026 23:59"),
        ("через день", "03.12.2026 23:59"),
        ("через 3 дня", "05.12.2026 23:59"),
        ("через три дня", "05.12.2026 23:59"),
        ("через 2 недели", "16.12.2026 23:59"),
        ("через две недели", "16.12.2026 23:59"),
        ("до 10 декабря", "10.12.2026 23:59"),
        ("к 15.12", "15.12.2026 23:59"),
        ("до 10.12.2026 20:00", "10.12.2026 20:00"),
        ("Срок сдачи 06.12.2026 в 18:00", "06.12.2026 18:00"),
        ("до пятницы 18:00", "04.12.2026 18:00"),
        ("до пятницы, 18:00", "04.12.2026 18:00"),
        ("до пятницы в 18:00", "04.12.2026 18:00"),
        ("до пятницы до 18 часов", "04.12.2026 18:00"),
        ("к понедельнику к 9:30", "07.12.2026 09:30"),
        ("до 10 декабря в 13.10", "10.12.2026 13:10"),
    ],
)
def test_a_named_deadline_is_resolved_on_the_turn_s_clock(text, expected):
    named = named_deadline(text, TODAY)
    assert named is not None and named.at == at(expected)


@pytest.mark.parametrize(
    "text",
    [
        "Подготовь задание по JOIN для ИС-21",
        "Напиши объявление: в пятницу принести ноутбуки",
        "Поставь срок в пятницу в 18:00",  # «в пятницу» is read as no deadline (test F3)
        "Сделай план занятия на пятницу",  # «на» without a deadline word
        "Сделай задание на завтра",
        "Индексы в среде PostgreSQL",
        "до следующей пятницы",  # this week's or next week's: the teacher names the date
        "до пятницы или до понедельника",  # two deadlines: none is chosen
    ],
)
def test_no_deadline_or_an_unclear_one_is_not_resolved(text):
    assert named_deadline(text, TODAY) is None


def test_the_teacher_s_words_and_what_was_computed_are_kept():
    named = named_deadline("Сделай задание со сроком до пятницы 18:00", TODAY)
    assert named.phrase == "до пятницы 18:00"
    assert (named.relative, named.time_stated, named.same_weekday) == (True, True, False)
    dated = named_deadline("Срок до 10 декабря", TODAY)
    assert (dated.phrase, dated.relative, dated.time_stated) == ("до 10 декабря", False, False)


def test_a_weekday_named_on_that_weekday_is_the_one_a_week_later():
    named = named_deadline("Срок до пятницы", FRIDAY)
    assert named.at == at("11.12.2026 23:59") and named.same_weekday
    assert named_deadline("до конца недели", date(2026, 12, 6)).at == at("06.12.2026 23:59")


def test_a_past_date_is_resolved_as_named_and_left_to_the_turn():
    assert named_deadline("Поставь срок до 01.12.2026", TODAY).at == at("01.12.2026 23:59")


def test_a_relative_deadline_is_grounded_by_the_text_that_names_it():
    text = "Сделай задание со сроком до пятницы"
    assert ground_deadline(at("04.12.2026 23:59"), [text], TODAY) == (
        at("04.12.2026 23:59"),
        None,
    )
    assert ground_deadline(at("04.12.2026 18:00"), [text], TODAY) == (
        at("04.12.2026 23:59"),
        "deadline_time_defaulted",
    )
    assert ground_deadline(at("04.12.2026 18:00"), ["до пятницы 18:00"], TODAY) == (
        at("04.12.2026 18:00"),
        None,
    )
    assert ground_deadline(at("10.12.2026 23:59"), [text], TODAY) == (None, "deadline_ignored")


# --- the turn ---------------------------------------------------------------------------------

FRIDAY_TEXT = "Сделай задание по JOIN для ИС-21 со сроком до пятницы"


def test_a_new_assignment_due_friday_is_due_this_friday(deps):
    # The real planner answered «до пятницы» with 10.12.2026 23:59: the teacher's words win.
    agent, _ = make_agent(
        [
            plan(
                make=["assignment"],
                search="JOIN практика задание",
                group="ИС-21",
                deadline="10.12.2026 23:59",
            ),
            said(SUGGESTION),
        ]
    )
    reply = ask(agent, deps, deps.conversations.create(TEACHER), FRIDAY_TEXT)
    saved = deps.drafts.get(draft_id=reply.draft_id, teacher_id=TEACHER).current
    assert saved.deadline == at("04.12.2026 23:59")
    assert "Срок: 04.12.2026 23:59 (пятница)" in reply.text
    assert "Срок сдачи: 04.12.2026 23:59." in reply.text
    assert render.DEADLINE_NOTICES["deadline_ignored"] not in reply.text
    assert render.DEADLINE_MISSING not in reply.text


def test_a_deadline_set_by_a_weekday_on_the_current_draft(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="04.12.2026 20:00")])
    reply = ask(agent, deps, cid, "Поставь срок до пятницы 18:00")
    assert steps(reply) == [("update_draft", "ok")]
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("04.12.2026 18:00") and saved.version == 2
    assert "Срок: 04.12.2026 18:00 (пятница)" in reply.text
    assert render.DEADLINE_NOTICES["deadline_time_defaulted"] not in reply.text


def test_a_deadline_moved_to_wednesday_on_a_wednesday_is_next_wednesday(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, deadline=DEADLINE)
    agent, _ = make_agent([plan(deadline="02.12.2026 23:59")])  # the planner took today
    reply = ask(agent, deps, cid, "Перенеси срок на среду")
    assert steps(reply) == [("update_draft", "ok")]
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("09.12.2026 23:59")
    assert "Срок: 09.12.2026 23:59 (среда)" in reply.text


def test_a_planned_time_the_teacher_did_not_name_becomes_23_59_with_the_notice(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="04.12.2026 18:00")])
    reply = ask(agent, deps, cid, "Поставь срок до пятницы")
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("04.12.2026 23:59")
    assert reply.text.endswith(render.DEADLINE_NOTICES["deadline_time_defaulted"])


def test_a_deadline_in_the_past_is_refused(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, deadline=DEADLINE)
    agent, _ = make_agent([plan(deadline="01.12.2026 23:59")])
    reply = ask(agent, deps, cid, "Поставь срок до 01.12.2026")
    assert reply.text == render.deadline_in_past(at("01.12.2026 23:59"))
    assert reply.trace == []
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.version == 1 and saved.deadline == DEADLINE


def test_a_question_about_the_deadline_does_not_set_one(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(), said("Уточните, пожалуйста.")])
    reply = ask(agent, deps, cid, "Срок до пятницы, верно?")
    assert "update_draft" not in [s.tool for s in reply.trace]
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


def test_an_announcement_about_friday_gets_no_deadline(deps):
    agent, _ = make_agent(
        [
            plan(make=["announcement"], group="ИС-21"),
            said("Уважаемые студенты! Занятия отменены до пятницы."),
        ]
    )
    reply = ask(
        agent,
        deps,
        deps.conversations.create(TEACHER),
        "Напиши объявление для ИС-21: занятия отменены до пятницы",
    )
    saved = deps.drafts.get(draft_id=reply.draft_id, teacher_id=TEACHER).current
    assert saved.deadline is None and "Срок:" not in reply.text


def test_the_offline_planner_sets_a_friday_deadline_too(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent = Agent(llm=OfflineLLM(), registry=build_registry())
    reply = ask(agent, deps, cid, "Поставь срок до пятницы")
    assert steps(reply) == [("update_draft", "ok")]
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("04.12.2026 23:59")


def test_friday_said_on_a_friday_is_next_friday_and_the_reply_says_so(conn):
    deps = build_deps(conn, FixedClock(datetime(2026, 12, 4, 10, 0, tzinfo=TZ)))
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="04.12.2026 23:59")])
    reply = ask(agent, deps, cid, "Поставь срок до пятницы")
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("11.12.2026 23:59")
    assert "Срок: 11.12.2026 23:59 (пятница)" in reply.text
    assert "Сегодня тоже пятница" in reply.text


# --- review round 1 ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # C1: a weekday next to a date that agrees with it is that date.
        ("Сделай задание по JOIN для ИС-21, срок до пятницы, 11 декабря", "11.12.2026 23:59"),
        ("Срок до 11.12 (пятница)", "11.12.2026 23:59"),
        # C1: a «до» in another sentence does not beat a date right after a deadline word.
        (
            "Сделай задание по JOIN для ИС-21 с дедлайном 10.12. Консультации до пятницы.",
            "10.12.2026 23:59",
        ),
        ("Срок 10.12, консультации до пятницы", "10.12.2026 23:59"),
        # C1: «… следующей недели» is that weekday of the next calendar week.
        ("Сделай задание со сроком до пятницы следующей недели", "11.12.2026 23:59"),
        ("Срок к четвергу следующей недели", "10.12.2026 23:59"),
        # I1: a date without a year a few days back is this year's, in the past.
        ("Поставь срок до 01.12", "01.12.2026 23:59"),
        ("Срок до 30 ноября", "30.11.2026 23:59"),
        ("Срок до 01.12.2027", "01.12.2027 23:59"),
        # Abbreviations and a common typo.
        ("Срок до пт", "04.12.2026 23:59"),
        ("Сдать к ср", "09.12.2026 23:59"),
        ("Срок до пятници", "04.12.2026 23:59"),
        ("Задание к среде, 18:00", "09.12.2026 18:00"),
    ],
)
def test_review_round_deadlines(text, expected):
    named = named_deadline(text, TODAY)
    assert named is not None and named.at == at(expected)


@pytest.mark.parametrize(
    "text",
    [
        "Срок до пятницы, 10 декабря",  # C1: 10.12 is a Thursday: nothing is resolved
        "Срок до пятницы, верно?",  # C2: a question
        "Напиши объявление для ИС-21: занятия отменены до пятницы",  # C2: no deadline word
        "Консультации до пятницы",
        "Подготовь задание по Docker к среде выполнения",  # «среда» of a program
        "Пример настройки в среде разработки к среде исполнения",
    ],
)
def test_review_round_no_deadline(text):
    assert named_deadline(text, TODAY) is None


def test_the_weekday_tables_leave_no_loop_variables_in_the_module():
    from app.agent import grounding

    assert not {"_weekday", "_forms", "_case", "_form"} & set(vars(grounding))


def saved_deadline(deps, reply):
    return deps.drafts.get(draft_id=reply.draft_id, teacher_id=TEACHER).current.deadline


@pytest.mark.parametrize(
    ("text", "planned", "expected"),
    [
        (
            "Сделай задание по JOIN для ИС-21, срок до пятницы, 11 декабря",
            "11.12.2026 23:59",
            "11.12.2026 23:59",
        ),
        (
            "Сделай задание по JOIN для ИС-21 с дедлайном 10.12. Консультации до пятницы.",
            "10.12.2026 23:59",
            "10.12.2026 23:59",
        ),
        (
            "Сделай задание по JOIN для ИС-21 со сроком до пятницы следующей недели",
            "04.12.2026 23:59",
            "11.12.2026 23:59",
        ),
    ],
)
def test_a_date_the_teacher_wrote_is_not_beaten_by_a_weekday(deps, text, planned, expected):  # C1
    agent, _ = make_agent(
        [
            plan(
                make=["assignment"],
                search="JOIN практика задание",
                group="ИС-21",
                deadline=planned,
            ),
            said(SUGGESTION),
        ]
    )
    reply = ask(agent, deps, deps.conversations.create(TEACHER), text)
    assert saved_deadline(deps, reply) == at(expected)


@pytest.mark.parametrize(
    "text",
    [
        "Напиши объявление для ИС-21: занятия отменены до пятницы",
        "Напиши объявление для ИС-21: срок сдачи практики 4 — до пятницы",
    ],
)
def test_an_announcement_gets_no_deadline_even_if_the_planner_gives_one(deps, text):  # C2
    agent, _ = make_agent(
        [
            plan(make=["announcement"], group="ИС-21", deadline="04.12.2026 23:59"),
            said("Уважаемые студенты! Занятия отменены до пятницы."),
        ]
    )
    reply = ask(agent, deps, deps.conversations.create(TEACHER), text)
    assert saved_deadline(deps, reply) is None
    assert "Срок сдачи" not in reply.text and "Срок: " not in reply.text
    assert render.DEADLINE_NOTICES["deadline_ignored"] in reply.text  # as on main


def test_a_question_about_the_deadline_sets_none_even_if_the_planner_gives_one(deps):  # C2
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="04.12.2026 23:59")])
    reply = ask(agent, deps, cid, "Срок до пятницы, верно?")
    assert "update_draft" not in [s.tool for s in reply.trace]
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1
    assert reply.text == render.DEADLINE_NOTICES["deadline_ignored"]  # as on main


@pytest.mark.parametrize(
    ("text", "planned"),
    [
        ("Поставь срок до 01.12", "01.12.2027 23:59"),
        ("Поставь срок до 30 ноября", "30.11.2027 23:59"),
    ],
)
def test_a_past_date_without_a_year_is_refused(deps, text, planned):  # I1
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, deadline=DEADLINE)
    agent, _ = make_agent([plan(deadline=planned)])
    reply = ask(agent, deps, cid, text)
    past = at(planned).replace(year=2026)
    assert reply.text == render.deadline_in_past(past) and reply.trace == []
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


def test_the_echo_states_the_deadline_that_was_saved(deps):  # I6
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="04.12.2026 18:00")])
    reply = ask(agent, deps, cid, "Поставь срок до пятницы, время 18:00")
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("04.12.2026 18:00")
    assert "Срок: 04.12.2026 18:00 (пятница)" in reply.text and "23:59" not in reply.text


def test_the_echo_follows_the_saved_draft(deps):  # I6, the Minor «echo before tools run»
    agent, _ = make_agent([plan(deadline="04.12.2026 23:59")])
    reply = ask(agent, deps, deps.conversations.create(TEACHER), "Поставь срок до пятницы")
    assert reply.text == render.NO_DRAFT  # nothing saved, so no «Срок: … так я понял»


# --- review round 2 ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # N1: «СР» is самостоятельная работа and «ВС» no Sunday: an abbreviation is a weekday
        # only in lower case, right after a preposition.
        ("Срок сдачи СР до пятницы", "04.12.2026 23:59"),
        ("Сделай задание по JOIN для ИС-21, сдать СР к пятнице", "04.12.2026 23:59"),
        ("Срок ВС до пятницы", "04.12.2026 23:59"),
        ("Сдать ВС до 10.12", "10.12.2026 23:59"),
        # N5: a polite request to set a deadline is a request, not a question.
        ("Можешь поставить срок до пятницы?", "04.12.2026 23:59"),
        ("Поставьте, пожалуйста, срок до пятницы?", "04.12.2026 23:59"),
        # N6: «среда» is a program's environment only before such a noun.
        ("Поставь срок до среды пожалуйста", "09.12.2026 23:59"),
        ("Срок до среды обязательно", "09.12.2026 23:59"),
        ("Сдать до среды студентам ИС-21", "09.12.2026 23:59"),
        # N7: a date without a year up to about six months back is this year's, in the past.
        ("Срок до 01.11", "01.11.2026 23:59"),
        ("Срок до 01.10", "01.10.2027 23:59"),
        ("Срок до 01.05", "01.05.2027 23:59"),
    ],
)
def test_review_round_2_deadlines(text, expected):
    named = named_deadline(text, TODAY)
    assert named is not None and named.at == at(expected)


@pytest.mark.parametrize(
    "text",
    [
        "Сдать СР",  # N1
        "Сделай задание по JOIN, занятия отменены до пятницы",  # N10: an event in its clause
        "Сделай задание по JOIN для ИС-21; консультации до пятницы",
    ],
)
def test_review_round_2_no_deadline(text):
    assert named_deadline(text, TODAY) is None


def test_an_abbreviation_in_capitals_does_not_beat_the_deadline(deps):  # N1
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="04.12.2026 23:59")])
    reply = ask(agent, deps, cid, "Срок сдачи СР до пятницы")
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("04.12.2026 23:59")
    assert "так я понял «до пятницы»" in reply.text and "«СР»" not in reply.text


@pytest.mark.parametrize(
    ("text", "planned"),
    [
        ("Можешь поставить срок до пятницы?", "04.12.2026 23:59"),  # N5
        ("Поставь срок до среды пожалуйста", "09.12.2026 23:59"),  # N6
        ("Срок до среды обязательно", "09.12.2026 23:59"),
    ],
)
def test_a_deadline_request_keeps_the_planner_s_date(deps, text, planned):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline=planned)])
    reply = ask(agent, deps, cid, text)
    assert steps(reply) == [("update_draft", "ok")]
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.deadline == at(planned)
    assert render.DEADLINE_NOTICES["deadline_ignored"] not in reply.text


def test_an_event_next_to_an_assignment_is_not_its_deadline(deps):  # N10
    agent, _ = make_agent(
        [
            plan(
                make=["assignment"],
                search="JOIN практика задание",
                group="ИС-21",
                deadline="04.12.2026 23:59",
            ),
            said(SUGGESTION),
        ]
    )
    text = "Сделай задание по JOIN для ИС-21, занятия отменены до пятницы"
    reply = ask(agent, deps, deps.conversations.create(TEACHER), text)
    assert saved_deadline(deps, reply) is None


def test_a_month_back_without_a_year_is_refused(deps):  # N7
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, deadline=DEADLINE)
    agent, _ = make_agent([plan(deadline="01.11.2027 23:59")])
    reply = ask(agent, deps, cid, "Поставь срок до 01.11")
    assert reply.text == render.deadline_in_past(at("01.11.2026 23:59")) and reply.trace == []
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


def test_a_date_rolled_to_next_year_names_the_year(deps):  # N7
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid)
    agent, _ = make_agent([plan(deadline="01.05.2027 23:59")])
    reply = ask(agent, deps, cid, "Поставь срок до 01.05")
    saved = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert saved.deadline == at("01.05.2027 23:59")
    assert render.deadline_year(at("01.05.2027 23:59"), "до 01.05") in reply.text


# --- review round 3 ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # R2: a clause that goes on with the assignment keeps its deadline.
        ("Сделай задание по JOIN для ИС-21, выполнить до пятницы", "04.12.2026 23:59"),
        ("Сделай задание по JOIN для ИС-21, прислать до пятницы", "04.12.2026 23:59"),
        ("Сделай задание по JOIN для ИС-21, решения принимаются до пятницы", "04.12.2026 23:59"),
        ("Сделай задание по JOIN для ИС-21, работы принимаются до пятницы", "04.12.2026 23:59"),
        # R3: a date without a year more than 45 days back is next year's.
        ("Срок до 30.06", "30.06.2027 23:59"),
        ("Срок до 15 июня", "15.06.2027 23:59"),
    ],
)
def test_review_round_3_deadlines(text, expected):
    named = named_deadline(text, TODAY)
    assert named is not None and named.at == at(expected)


def test_an_assignment_clause_keeps_the_planner_s_deadline(deps):  # R2
    agent, _ = make_agent(
        [
            plan(
                make=["assignment"],
                search="JOIN практика задание",
                group="ИС-21",
                deadline="04.12.2026 23:59",
            ),
            said(SUGGESTION),
        ]
    )
    text = "Сделай задание по JOIN для ИС-21, решения принимаются до пятницы"
    reply = ask(agent, deps, deps.conversations.create(TEACHER), text)
    assert saved_deadline(deps, reply) == at("04.12.2026 23:59")
    assert render.DEADLINE_NOTICES["deadline_ignored"] not in reply.text


# --- review round 4 ---------------------------------------------------------------------------


def test_a_noun_in_ть_does_not_go_on_with_the_assignment():  # M2
    text = "Сделай задание по JOIN для ИС-21, часть занятий отменена до пятницы"
    assert named_deadline(text, TODAY) is None
