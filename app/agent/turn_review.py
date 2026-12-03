"""The review branch of a turn (D4): a submitted work checked by the rubric of its assignment.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import TYPE_CHECKING

from app.agent import compose, render
from app.agent.drafting import base_document, find_requirements, unquoted, work_named
from app.agent.reply import ReviewReply
from app.agent.review import NotSql, ReviewResult, check_submission
from app.llm.client import LLMError
from app.sources.schedule import SourceUnavailable

if TYPE_CHECKING:
    from app.agent.turn import Turn

PASTED_WORK_NAME = "Работа из сообщения"
_WORD = re.compile(r"\w+")
# Words that may come before the request's own verb: «Пожалуйста, проверьте…», «А теперь
# проверь…».
_LEAD_INS = frozenset(
    {
        "пожалуйста",
        "прошу",
        "нужно",
        "надо",
        "можешь",
        "можете",
        "помоги",
        "помогите",
        "а",
        "и",
        "теперь",
        "еще",
        "также",
        "тогда",
        "так",
        "ну",
        "вот",
        "заодно",
    }
)
# What may open a message before the request: a greeting or thanks («Добрый день, коллеги!
# Проверь…», «Здравствуйте, проверьте…»), an opener («Итак, …») or a question. Any other
# sentence is the teacher's own text: «Студенты! Проверьте работу…» is no request to check one.
_OPENING = re.compile(
    r"\s*(?:(?:привет\w*|здравствуй\w*|добр(?:ый|ое|ого)\s+\w+|спасибо(?:\s+большое)?"
    r"|благодарю|отлично|хорошо|ок|окей|итак|а|теперь|ещ[её]|и|также|тогда|так|ну)"
    r"(?:[ \t]*,?[ \t]*коллеги)?[ \t]*(?:[,.!…]+[ \t]*\n?\s*|\n\s*)"
    r"|[^.!?…\n:]*\?+\s*)",
    re.IGNORECASE,
)
# A question that asks to write or edit opens nothing: «Можешь написать объявление? Проверьте…».
_WRITING = re.compile(
    r"(?<!\w)(?:(?:напиш|напис|укаж|указ|сформулир|добав|впиш|допиш|замен|исправ|перепиш"
    r"|встав)\w*|сделай|сделайте)(?!\w)",
    re.IGNORECASE,
)
_REVIEW_VERBS = frozenset(
    {
        "проверь",
        "проверьте",
        "проверить",
        "проверим",
        "проверишь",
        "проверка",
        "проверку",
        "оцени",
        "оцените",
        "оценить",
    }
)
# A message that asks to edit the draft is an edit, whatever it says about checking a work.
# Only the teacher's imperatives count: «исправленную работу», «он добавил JOIN» are no edit.
_EDIT_IMPERATIVES = frozenset(
    {
        "добавь",
        "добавьте",
        "допиши",
        "допишите",
        "дополни",
        "дополните",
        "припиши",
        "припишите",
        "впиши",
        "впишите",
        "вставь",
        "вставьте",
        "замени",
        "замените",
        "поменяй",
        "поменяйте",
        "исправь",
        "исправьте",
        "поправь",
        "поправьте",
        "удали",
        "удалите",
        "убери",
        "уберите",
        "вычеркни",
        "вычеркните",
        "перепиши",
        "перепишите",
        "измени",
        "измените",
        "сократи",
        "сократите",
    }
)
# What the teacher may ask to check that is not a student's work: «проверь черновик».
_NOT_A_WORK = ("черновик", "формулировк", "текст", "срок", "расписани")
_FILLERS = frozenset({"пожалуйста", "еще", "раз", "также", "тоже", "ка"})
_WORK_NOUNS = frozenset(
    {"работа", "работы", "работу", "работе", "работой", "работ", "работам", "работами", "работах"}
)
_WORK_STEMS = ("решени", "домашк", "лабораторн", "контрольн", "сдач")
# «Проверь запрос: SELECT …» asks about the teacher's own SQL, not a student's work.
_NOT_PASTED = ("запрос", "пример", "задани")
# A student named after the verb: «Проверь Иванова: SELECT …», «Проверь Иванову: …».
_SURNAME = re.compile(
    r"[А-ЯЁ][а-яё]{2,}(?:ова|ева|ёва|ина|ына|ову|еву|ёву|ину|ыну|ского|цкого|ой|ого)"
    r"|[A-Z][a-z]{2,}"
)
# The teacher's own query or example: «Проверь Иванова, мой запрос: …».
_OWN_QUERY = re.compile(
    r"(?<!\w)(?:мо[йияеё]|наш[иае]?|сво[йияеё])\s+(?:запрос|пример|задани)", re.IGNORECASE
)
# A work pasted into the message: SQL that starts a line or follows a colon. SQL inside a
# sentence («Что вернёт запрос SELECT …?») is a question, not a work.
_PASTED_SQL = re.compile(
    r"(?:^|(?<=:))\s*(?P<sql>--|/\*|(?:select|with|insert|update|delete|create|alter|drop)\b)",
    re.IGNORECASE | re.MULTILINE,
)


def _lower(word: str) -> str:
    return word.lower().replace("ё", "е")


def _review_words(text: str) -> list[str] | None:
    """The words after the review verb that leads the request, as written, quotes left out.

    The verb may follow lead-ins («пожалуйста», «а теперь») and an opening: a first sentence
    or a greeting before a comma. None when no such verb leads the request, when the message
    asks to edit the draft, or when what it checks is the draft itself: its text, its
    wording, its deadline or the schedule.
    """
    plain = unquoted(text)
    lowered = [_lower(word) for word in _WORD.findall(plain)]
    if any(word in _EDIT_IMPERATIVES or word.startswith("черновик") for word in lowered):
        return None
    start = 0
    for _ in range(3):
        words = _after_review_verb(_WORD.findall(plain[start:]))
        if words is not None:
            return words
        opening = _OPENING.match(plain, start)
        if opening is None or _WRITING.search(opening.group()):
            return None
        start = opening.end()
    return None


def _after_review_verb(words: Sequence[str]) -> list[str] | None:
    lowered = [_lower(word) for word in words]
    first = next((i for i, word in enumerate(lowered) if word not in _LEAD_INS), len(words))
    if first == len(words) or lowered[first] not in _REVIEW_VERBS:
        return None
    rest = [word for word in words[first + 1 :] if _lower(word) not in _FILLERS]
    if rest and _lower(rest[0]).startswith(_NOT_A_WORK):
        return None
    return rest


def _names_work(words: Sequence[str]) -> bool:
    lowered = [_lower(word) for word in words]
    return any(
        word in _WORK_NOUNS or word == "дз" or word.startswith(_WORK_STEMS) for word in lowered
    )


def asks_review(text: str, *, work_waiting: bool = False) -> bool:
    """Whether the teacher asks to check a work: «проверь работу», «оцените решения».

    With a work waiting for its review the verb alone is enough («проверь её»).
    """
    words = _review_words(text)
    return words is not None and (work_waiting or _names_work(words))


def pasted_work(text: str) -> tuple[str, str] | None:
    """The request and the work of a message that asks to check SQL pasted after it.

    «Проверь по практике 4: SELECT …» gives («Проверь по практике 4», «SELECT …»). The request
    names a work («работу», «решение», «практике 4») or a student («Проверь Иванова:») and
    not the teacher's own query or example, or is the verb alone («Проверь:»).
    """
    for match in _PASTED_SQL.finditer(text):
        request = text[: match.start("sql")].strip().removesuffix(":").strip()
        words = _review_words(request)
        if words is None or (words and _lower(words[0]).startswith(_NOT_PASTED)):
            continue
        student = (
            bool(words)
            and _SURNAME.fullmatch(words[0]) is not None
            and _OWN_QUERY.search(request) is None
        )
        if not words or _names_work(words) or work_named(request) or student:
            return request, text[match.start("sql") :].strip()
    return None


def pasted_work_note(work: str) -> str:
    """What the conversation keeps of a pasted work: its size, never its text."""
    count = len(work.splitlines())
    if count % 10 == 1 and count % 100 != 11:
        lines = "строка"
    elif 2 <= count % 10 <= 4 and not 12 <= count % 100 <= 14:
        lines = "строки"
    else:
        lines = "строк"
    return f"[приложена работа студента, {count} {lines}]"


def without_work(turn: Turn) -> None:
    """A request to check a work with none attached: how to attach one, and the criteria the
    work named in the request will be checked by, quoted from the materials. No draft changes.
    """
    turn.parts.append(render.REVIEW_HOW_TO_ATTACH)
    if turn.edit_set_aside:
        turn.parts.append(render.REVIEW_EDIT_SET_ASIDE)
    query = turn.plan.search or work_named(turn.question)
    if not query:
        return
    hits, _ = turn.search(query)
    if hits is None:
        return  # the server's text says why: nothing found, which course, an outage
    try:
        base = base_document(hits, turn.deps.materials.document_sections)
    except SourceUnavailable:
        turn.parts.append(render.MATERIALS_UNAVAILABLE)
        return
    criteria = find_requirements(hits, base).criteria
    if criteria is None:
        turn.parts.append(render.REVIEW_NO_CRITERIA)
        return
    turn.parts.append(render.review_criteria(criteria))
    turn.reply.sources = [criteria.ref()]


def review(turn: Turn, submission_id: str) -> bool:
    """Check the work by the rubric of its assignment and save a `feedback` draft.

    The server finds the assignment and decides the points; the model only writes a short
    comment over the server's findings. False (with the server's text added) only when the
    assignment was not found: an outage, a failed search or a question about the course keeps
    the work pending, so a later message still continues this review.
    """
    work = turn.deps.submissions.get(submission_id=submission_id, teacher_id=turn.teacher_id)
    hits, status = turn.search(
        turn.plan.search or turn.question, empty_text=render.REVIEW_NEEDS_ASSIGNMENT
    )
    if hits is None:
        return status != "empty"  # only a search that found nothing gives the work up
    try:
        base = base_document(hits, turn.deps.materials.document_sections)
    except SourceUnavailable:
        turn.parts.append(render.MATERIALS_UNAVAILABLE)
        return True
    requirements = find_requirements(hits, base)
    task, criteria = requirements.task, requirements.criteria
    if task is None or criteria is None:
        turn.parts.append(render.REVIEW_NEEDS_ASSIGNMENT)
        return False
    # The review does not quote the format, but it waits for the teacher's choice (D5):
    # the work stays pending, so the reply to the question continues this review.
    if turn.settle_formats([] if requirements.format is None else [requirements.format]) is None:
        return True
    try:
        result = check_submission(work.text, criteria)
    except NotSql:
        # The teacher sends the file again: this work is not reviewed later.
        turn.release_review()
        turn.parts.append(render.REVIEW_NOT_SQL)
        return True
    if not result.criteria:
        turn.parts.append(render.REVIEW_NO_SCALE)
        return True
    comment, note = _review_comment(turn, work.text, result, [task.text, criteria.text])
    saved = turn.tool(
        "review_submission",
        submission_id=submission_id,
        task_anchor=task.anchor,
        criteria_anchor=criteria.anchor,
        group=turn.group,
        result=result.model_dump(),
        comment=comment,
    )
    if saved.status != "ok" or saved.draft_id is None:
        turn.parts.append(render.tool_problem(saved))
        return True
    turn.release_review()
    draft = turn.show_saved(saved.draft_id)
    if note is not None:
        turn.parts.append(note)
    if turn.plan.publish:
        turn.parts.append(render.NOT_PUBLISHABLE)
    turn.reply.sources = saved.sources
    turn.reply.review = ReviewReply(
        draft_id=draft.id,
        submission_id=submission_id,
        points=result.points,
        maximum=result.maximum,
        criteria=result.criteria,
    )
    return True


def _review_comment(
    turn: Turn, work: str, result: ReviewResult, section_texts: Sequence[str]
) -> tuple[str | None, str | None]:
    """The model's comment, or None and the server's note when it cannot be used."""
    try:
        written = compose.review_comment(turn.llm, work=work, criteria=result.criteria)
    except LLMError as exc:
        turn.reply.status = "llm_unavailable"
        return None, render.REVIEW_COMMENT_SKIPPED.format(code=exc.code)
    if compose.states_points(written) or turn.ungrounded(written, section_texts, []):
        return None, render.REVIEW_COMMENT_REJECTED
    return written, None
