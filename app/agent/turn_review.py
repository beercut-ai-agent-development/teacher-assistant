"""The review branch of a turn (D4): a submitted work checked by the rubric of its assignment.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import TYPE_CHECKING

from app.agent import compose, render
from app.agent.drafting import base_document, find_requirements, work_named
from app.agent.reply import ReviewReply
from app.agent.review import NotSql, ReviewResult, check_submission
from app.llm.client import LLMError
from app.sources.schedule import SourceUnavailable

if TYPE_CHECKING:
    from app.agent.turn import Turn

PASTED_WORK_NAME = "Работа из сообщения"
_WORD = re.compile(r"\w+")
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
_WORK_NOUNS = frozenset(
    {"работа", "работы", "работу", "работе", "работой", "работ", "работам", "работами", "работах"}
)
_WORK_STEMS = ("решени", "домашк", "лабораторн", "контрольн")
# A work pasted into the message: SQL that starts a line or follows a colon. SQL inside a
# sentence («Что вернёт запрос SELECT …?») is a question, not a work.
_PASTED_SQL = re.compile(
    r"(?:^|(?<=:))\s*(?P<sql>--|/\*|(?:select|with|insert|update|delete|create|alter|drop)\b)",
    re.IGNORECASE | re.MULTILINE,
)


def asks_review(text: str, *, work_waiting: bool = False) -> bool:
    """Whether the teacher asks to check a work: «проверь работу», «оцените решения».

    With a work waiting for its review the verb alone is enough («проверь её»).
    """
    words = [word.lower().replace("ё", "е") for word in _WORD.findall(text)]
    if not any(word in _REVIEW_VERBS for word in words):
        return False
    return work_waiting or any(
        word in _WORK_NOUNS or word.startswith(_WORK_STEMS) for word in words
    )


def pasted_work(text: str) -> tuple[str, str] | None:
    """The request and the work of a message that asks to check SQL pasted after it.

    «Проверь по практике 4: SELECT …» gives («Проверь по практике 4», «SELECT …»).
    """
    for match in _PASTED_SQL.finditer(text):
        request = text[: match.start("sql")].strip().removesuffix(":").strip()
        work = text[match.start("sql") :].strip()
        if asks_review(request, work_waiting=True):
            return request, work
    return None


def without_work(turn: Turn) -> None:
    """A request to check a work with none attached: how to attach one, and the criteria the
    work named in the request will be checked by, quoted from the materials. No draft changes.
    """
    turn.parts.append(render.REVIEW_HOW_TO_ATTACH)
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
