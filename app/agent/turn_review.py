"""The review branch of a turn (D4): a submitted work checked by the rubric of its assignment.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING

from app.agent import compose, render
from app.agent.drafting import base_document, find_requirements
from app.agent.reply import ReviewReply
from app.agent.review import NotSql, ReviewResult, check_submission
from app.llm.client import LLMError
from app.sources.schedule import SourceUnavailable

if TYPE_CHECKING:
    from app.agent.turn import Turn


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
        turn.deps.conversations.update_state(
            turn.cid, pending_submission_id=None, pending_submission_tries=None
        )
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
    turn.deps.conversations.update_state(
        turn.cid, pending_submission_id=None, pending_submission_tries=None
    )
    draft = turn.deps.drafts.get(draft_id=saved.draft_id, teacher_id=turn.teacher_id)
    current = draft.current
    course = turn.course_by_id(draft.course_id)
    turn.parts.append(
        render.draft_saved(
            kind=draft.kind,
            version=current.version,
            course_title=course["title"] if course else draft.course_id,
            group=current.group_id,
            title=current.title,
            body=current.body,
            deadline=current.deadline,
        )
    )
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
