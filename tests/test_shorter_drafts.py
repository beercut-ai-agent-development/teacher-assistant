"""«Сделай короче»: the new version is shorter, repeats nothing and quotes the materials verbatim.

The real run: after an assignment by practice 4, «сделай короче» went to the line edit and
GigaChat answered with line 2 («Напишите два запроса к базе `shop`:») rewritten as the whole
numbered list in one paragraph. The server replaced only that line, so version 2 had the list
twice and was longer than version 1.
"""

import json

import pytest

from app.agent import render
from app.agent.compose import REVISION_SYSTEM, SUGGESTIONS_SYSTEM
from app.agent.drafting import assignment_body, find_requirements, insert_addition
from app.agent.offline import OfflineLLM
from app.agent.orchestrator import Agent
from app.agent.plan import PLAN_RULES
from app.agent.tools import build_registry
from app.drafts import DraftKind
from app.llm.client import LLMResponse
from tests.helpers import ask, make_agent, plan, said
from tests.test_agent import TEACHER, current_draft, line_reply, steps

ANCHORS = (
    "db/praktika-4#zadanie",
    "db/praktika-4#format-sdachi",
    "db/praktika-4#kriterii-i-shkala",
)
# The suggestions GigaChat wrote for that assignment.
GIGACHAT_SUGGESTIONS = (
    "- Пример данных для самопроверки: создайте таблицу `orders` с полями `order_id`,"
    " `customer_id`, `order_date` и таблицу `customers` с `customer_id`, `customer_name`."
    " Заполните их несколькими записями, включая случаи, когда у клиента нет заказов.\n"
    "- Подсказка: при использовании LEFT JOIN убедитесь, что все записи из левой таблицы"
    " (`customers`) присутствуют в результате, даже если у них нет соответствующих записей"
    " в правой таблице (`orders`).\n"
    "- Типичная ошибка: забывают указать условие соединения (`ON`) в запросе JOIN, что"
    " приводит к ошибке или неверному результату."
)
# GigaChat's answer to the line edit for «сделай короче»: line 2 with the list flattened in.
GIGACHAT_LINE = json.dumps(
    {
        "line": 2,
        "text": "Напишите два запроса к базе `shop`: 1. INNER JOIN: список заказов с именем"
        " клиента (таблицы `orders` и `customers`). 2. LEFT JOIN: список всех клиентов с их"
        " заказами, включая клиентов без заказов.",
    },
    ensure_ascii=False,
)
SHORT_SUGGESTIONS = (
    "- Самопроверка: таблицы `orders` и `customers`, среди клиентов один без заказов.\n"
    "- Подсказка: LEFT JOIN оставляет всех клиентов.\n"
    "- Типичная ошибка: нет условия `ON`."
)
ASSIGNMENT_TEXT = "Сделай задание по JOIN для ИС-21"
ASSIGNMENT_PLAN = {"make": ["assignment"], "search": "JOIN практика задание", "group": "ИС-21"}


class PromptLLM:
    """A model double that answers by the request's system prompt, as GigaChat did in the run.

    The planner gets `plans` in order, a prompt in `answers` gets its text, any other request
    gets `other`. `systems` records the system prompt of every request.
    """

    def __init__(self, plans, answers, other):
        self._plans = list(plans)
        self._answers = answers
        self._other = other
        self.systems = []

    def complete(self, messages, **kw):
        system = messages[0].content
        self.systems.append(system)
        if system.startswith(PLAN_RULES):
            return self._plans.pop(0)
        return LLMResponse(content=self._answers.get(system, self._other))


def gigachat_agent(*later_plans, other=SHORT_SUGGESTIONS):
    llm = PromptLLM(
        [plan(**ASSIGNMENT_PLAN), *later_plans],
        {SUGGESTIONS_SYSTEM: GIGACHAT_SUGGESTIONS, REVISION_SYSTEM: GIGACHAT_LINE},
        other,
    )
    return Agent(llm=llm, registry=build_registry()), llm


def sections(deps):
    return [deps.materials.get_section(anchor) for anchor in ANCHORS]


def test_shorter_is_shorter_repeats_nothing_and_keeps_the_quotes(deps):  # the real run
    agent, llm = gigachat_agent(plan(edit=True))
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    old = deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current
    reply = ask(agent, deps, cid, "сделай короче")
    new = deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current
    assert new.version == 2 and steps(reply) == [("update_draft", "ok")]
    assert len(new.body) < len(old.body)
    for section in sections(deps):
        assert section.text in new.body  # quoted from the materials, verbatim
    for line in ("INNER JOIN: список заказов с именем клиента", "LEFT JOIN: список всех клиентов"):
        assert new.body.count(line) == 1
    assert new.body.endswith(SHORT_SUGGESTIONS)
    assert REVISION_SYSTEM not in llm.systems
    assert "Черновик обновлён: задание, версия 2." in reply.text
    assert "цитаты из материалов курса" in reply.text


def test_a_line_edit_of_quoted_material_changes_nothing(deps):  # the real run, another request
    agent, _ = gigachat_agent(plan(edit=True))
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    reply = ask(agent, deps, cid, "Перепиши условие одним абзацем")
    current = deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current
    assert current.version == 1 and reply.trace == []
    assert reply.text == render.edit_of_a_quote("Практика 4. Соединения таблиц (JOIN) — Задание")


LIST_BODY = (
    "Условие\n"
    "Напишите два запроса:\n"
    "1. INNER JOIN: список заказов с именем клиента.\n"
    "2. LEFT JOIN: список всех клиентов с их заказами."
)


def test_a_line_edit_that_repeats_other_lines_changes_nothing(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, body=LIST_BODY)
    flattened = (
        "Напишите два запроса: 1. INNER JOIN: список заказов с именем клиента."
        " 2. LEFT JOIN: список всех клиентов с их заказами."
    )
    agent, _ = make_agent([plan(edit=True), said(line_reply(2, flattened))])
    reply = ask(agent, deps, cid, "Перепиши условие одним абзацем")
    assert reply.text == render.EDIT_REPEATS and reply.trace == []
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


def quoted_only(deps):
    hits = sections(deps)
    return assignment_body(find_requirements(hits, hits), None)


def test_only_quoted_material_is_not_shortened_and_the_reply_says_so(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(
        deps, cid, body=quoted_only(deps), sources=[s.ref() for s in sections(deps)]
    )
    agent, llm = make_agent([plan(edit=True)])
    reply = ask(agent, deps, cid, "Сделай короче")
    assert reply.text == render.shorten_only_quotes(["Условие", "Формат сдачи", "Критерии и шкала"])
    assert len(llm.calls) == 1 and reply.trace == []
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


def test_a_text_that_is_not_shorter_changes_nothing(deps):
    agent, _ = gigachat_agent(plan(edit=True), other=GIGACHAT_SUGGESTIONS + "\n- Ещё пункт.")
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    reply = ask(agent, deps, cid, "Сократи задание")
    assert reply.text == render.SHORTEN_FAILED and reply.trace == []
    assert deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current.version == 1


def test_a_shorter_text_with_an_invented_date_changes_nothing(deps):
    agent, _ = gigachat_agent(plan(edit=True), other="- Сдать до 20.12.2026.")
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    reply = ask(agent, deps, cid, "сделай покороче")
    assert reply.text == render.DATE_GUARD_DRAFT.format(dates="20.12.2026")
    assert deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current.version == 1


def test_a_shorter_text_that_repeats_a_quote_changes_nothing(deps):
    # The model put the condition into the suggestions: the draft would have it twice.
    repeated = "- INNER JOIN: список заказов с именем клиента (таблицы `orders` и `customers`)."
    agent, _ = gigachat_agent(plan(edit=True), other=repeated)
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    reply = ask(agent, deps, cid, "Сделай короче")
    assert reply.text == render.SHORTEN_REPEATS and reply.trace == []
    assert deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current.version == 1


ANNOUNCEMENT = (
    "Уважаемые студенты! Сообщаем вам, что практическое занятие по базам данных, которое"
    " должно было пройти в аудитории А-305, переносится в аудиторию А-101. Пожалуйста,"
    " не опаздывайте и возьмите с собой ноутбуки, чтобы выполнить практическую работу."
)
SHORT_ANNOUNCEMENT = "Уважаемые студенты! Практика переносится в А-101. Возьмите ноутбуки."


def test_an_announcement_is_shortened_whole(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(
        deps,
        cid,
        kind=DraftKind.ANNOUNCEMENT,
        title="Объявление для группы ИС-21",
        body=ANNOUNCEMENT,
        sources=[],
    )
    agent, llm = make_agent([plan(edit=True), said(SHORT_ANNOUNCEMENT)])
    reply = ask(agent, deps, cid, "Сделай короче")
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.body == SHORT_ANNOUNCEMENT and current.version == 2
    assert steps(reply) == [("update_draft", "ok")]
    assert "<data>\nУважаемые студенты! Сообщаем" in llm.calls[1][0][1].content
    assert "цитаты" not in reply.text


LESSON_BODY = (
    "Тема: SQL JOIN\n\nЭтапы\n"
    "1. Организационный момент и цели — 5 мин. Преподаватель называет тему, цели занятия"
    " и учебную базу shop, на которой студенты будут писать запросы."
)


def test_a_lesson_plan_line_made_shorter_is_kept_and_a_longer_one_is_refused(deps):
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(
        deps, cid, kind=DraftKind.LESSON_PLAN, title="План", body=LESSON_BODY, sources=[]
    )
    stage = "1. Организационный момент и цели — 5 мин. Тема и цели занятия."
    longer = LESSON_BODY.splitlines()[-1] + " Студенты записывают цели в тетрадь."
    agent, _ = make_agent(
        [
            plan(edit=True),
            said(line_reply(3, longer)),
            plan(edit=True),
            said(line_reply(3, stage)),
        ]
    )
    refused = ask(agent, deps, cid, "Сделай короче")
    assert refused.text == render.SHORTEN_FAILED
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1
    ask(agent, deps, cid, "Сделай короче")
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.version == 2 and current.body.endswith(stage)


def test_offline_shortening_changes_nothing(deps):
    agent, _ = gigachat_agent()
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    offline = Agent(llm=OfflineLLM(), registry=build_registry())
    # «Сделай …» alone has no edit cue for the offline planner; «Исправь» has.
    reply = ask(offline, deps, cid, "Исправь текст, сделай его короче")
    assert render.EDIT_NEEDS_MODEL in reply.text
    assert [(s.tool, s.status) for s in reply.trace] == [("update_draft", "refused")]
    assert deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current.version == 1


# --- review round 1 ---------------------------------------------------------------------------


def test_a_placeholder_before_a_quote_is_not_part_of_the_quote(deps):  # I5
    task, _, criteria = sections(deps)
    body = assignment_body(find_requirements([task, criteria], [task, criteria]), None)
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, body=body, sources=[task.ref(), criteria.ref()])
    lines = body_lines(body)
    number = next(n for n, line in enumerate(lines, 1) if line.startswith("В материалах курса"))
    agent, _ = make_agent([plan(edit=True), said(line_reply(number, "Один SQL-файл."))])
    reply = ask(agent, deps, cid, "Укажи формат сдачи: один SQL-файл")
    assert steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert "Формат сдачи\nОдин SQL-файл." in current.body and criteria.text in current.body


def body_lines(body):
    return [line for line in body.splitlines() if line.strip()]


EXTRA = (
    "Дополнительно: перед сдачей запустите оба запроса на учебной базе shop и убедитесь,"
    " что они выполняются без ошибок и возвращают ожидаемое число строк."
)


def test_two_own_blocks_are_shortened_in_one_request(deps):  # Minor: one model call
    hits = sections(deps)
    body = insert_addition(
        assignment_body(find_requirements(hits, hits), GIGACHAT_SUGGESTIONS), EXTRA
    )
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, body=body, sources=[s.ref() for s in hits])
    shortened = (
        "[фрагмент 1]\nПеред сдачей запустите запросы на базе shop.\n"
        "[фрагмент 2]\n- Подсказка: LEFT JOIN оставляет всех клиентов."
    )
    agent, llm = make_agent([plan(edit=True), said(shortened)])
    reply = ask(agent, deps, cid, "Сделай короче")
    assert len(llm.calls) == 2 and steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert "Перед сдачей запустите запросы на базе shop." in current.body
    assert current.body.endswith("- Подсказка: LEFT JOIN оставляет всех клиентов.")
    assert EXTRA not in current.body and "[фрагмент" not in current.body


def test_a_request_to_shorten_a_quote_is_refused(deps):  # Minor: «Сократи условие задания»
    agent, llm = gigachat_agent(plan(edit=True))
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    calls = len(llm.systems)
    reply = ask(agent, deps, cid, "Сократи условие задания")
    assert reply.text == render.shorten_only_quotes(["Условие"], whole_draft=False)
    assert len(llm.systems) == calls + 1  # the planner only
    assert deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current.version == 1


@pytest.mark.parametrize(
    ("text", "body", "line"),
    [
        ("Перепиши первую строку: «Кратко о JOIN»", "Два запроса", "Кратко о JOIN"),
        (
            "Исправь строку про сжатие таблиц",
            "Сжатие таблиц в PostgreSQL",
            "Сжатие таблиц в PostgreSQL 16",
        ),
    ],
)
def test_a_shorten_word_in_quotes_or_a_noun_is_no_request_to_shorten(
    deps, text, body, line
):  # Minor
    cid = deps.conversations.create(TEACHER)
    draft = current_draft(deps, cid, body=body, sources=[])
    agent, _ = make_agent([plan(edit=True), said(line_reply(1, line))])
    reply = ask(agent, deps, cid, text)
    assert steps(reply) == [("update_draft", "ok")]
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.body == line


# --- review round 2 ---------------------------------------------------------------------------


def two_blocks(deps):
    hits = sections(deps)
    body = insert_addition(
        assignment_body(find_requirements(hits, hits), GIGACHAT_SUGGESTIONS), EXTRA
    )
    cid = deps.conversations.create(TEACHER)
    return cid, current_draft(deps, cid, body=body, sources=[s.ref() for s in hits])


def test_marks_in_capitals_or_markdown_are_read(deps):  # N3
    cid, draft = two_blocks(deps)
    shortened = (
        "**[Фрагмент 1]**\nПеред сдачей запустите запросы на базе shop.\n"
        "## [ФРАГМЕНТ 2]:\n- Подсказка: LEFT JOIN оставляет всех клиентов."
    )
    agent, _ = make_agent([plan(edit=True), said(shortened)])
    reply = ask(agent, deps, cid, "Сделай короче")
    assert steps(reply) == [("update_draft", "ok")]
    current = deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current
    assert current.body.endswith("- Подсказка: LEFT JOIN оставляет всех клиентов.")
    assert "Фрагмент" not in current.body and "**" not in current.body


def test_a_reply_without_the_marks_says_the_format_was_not_followed(deps):  # N3
    cid, draft = two_blocks(deps)
    agent, _ = make_agent([plan(edit=True), said("Вот короче: запустите запросы на shop.")])
    reply = ask(agent, deps, cid, "Сделай короче")
    assert reply.text == render.SHORTEN_BAD_FORMAT and reply.status == "ok"
    assert deps.drafts.get(draft_id=draft.id, teacher_id=TEACHER).current.version == 1


@pytest.mark.parametrize(
    "text",
    [
        "Сделай короче, но критерии оставь как есть",  # N4: a quote named to keep it
        "Сделай короче, условие не трогай",
        "Сократи задание, формат сдачи не меняй",
    ],
)
def test_a_quote_named_to_keep_it_is_no_request_to_shorten_it(deps, text):
    agent, _ = gigachat_agent(plan(edit=True))
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    reply = ask(agent, deps, cid, text)
    new = deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current
    assert new.version == 2 and steps(reply) == [("update_draft", "ok")]
    assert new.body.endswith(SHORT_SUGGESTIONS)


# --- review round 3 ---------------------------------------------------------------------------


def test_a_quote_kept_after_and_does_not_protect_the_one_before(deps):  # R6
    agent, llm = gigachat_agent(plan(edit=True))
    cid = deps.conversations.create(TEACHER)
    made = ask(agent, deps, cid, ASSIGNMENT_TEXT)
    calls = len(llm.systems)
    reply = ask(agent, deps, cid, "Сократи условие и не трогай критерии")
    assert reply.text == render.shorten_only_quotes(["Условие"], whole_draft=False)
    assert len(llm.systems) == calls + 1  # the planner only
    assert deps.drafts.get(draft_id=made.draft_id, teacher_id=TEACHER).current.version == 1
