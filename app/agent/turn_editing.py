"""The current draft's branch of a turn (spec 4.6): an edit, a deadline, a publication.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.agent import compose, render
from app.agent.drafting import insert_addition, numbered_lines, replace_line, replace_text
from app.agent.plan import asks_to_add, replacement_request
from app.agent.reply import TraceStep, append_step
from app.llm.client import LLMError

if TYPE_CHECKING:
    from app.agent.turn import Turn


def current_draft_work(turn: Turn) -> None:
    draft = turn.current_draft()
    if draft is None:
        if turn.plan.publish:
            turn.publish()
        else:
            turn.parts.append(render.NO_DRAFT)
        return
    body: str | None = None
    if turn.plan.edit:
        body = _edited(turn, draft.current.body)
        if body is None:
            return
    if body is not None or turn.plan.deadline:
        result = turn.tool("update_draft", body=body, deadline=turn.plan.deadline or None)
        if result.status != "ok":
            turn.parts.append(render.tool_problem(result))
            return
        current = turn.deps.drafts.get(draft_id=draft.id, teacher_id=turn.teacher_id).current
        turn.parts.append(
            render.draft_updated(
                kind=draft.kind,
                version=current.version,
                body=None if body is None else current.body,
                deadline=current.deadline,
            )
        )
    if turn.plan.publish:
        turn.publish()


def _edited(turn: Turn, current: str) -> str | None:
    """The new body of an edit; the server applies it, so the rest stays verbatim.

    None (with the reply part added) when the edit stops the turn.
    """
    request = turn.question
    replacement = replacement_request(request)
    named = None if replacement is None else replace_text(current, *replacement)
    try:
        if asks_to_add(request):
            written = compose.addition(turn.llm, request=request, body=current)
            body: str | None = insert_addition(current, written)
        elif named is not None:
            written, body = "", named  # the teacher's own words: no model, no date guard
        else:
            edit = compose.revision(
                turn.llm,
                request=request,
                lines=numbered_lines(current),
                constrained=turn.constrained,
            )
            written, body = edit.text, replace_line(current, edit.line, edit.text)
    except LLMError as exc:
        if exc.code == "needs_model":
            # The offline stand-in does not guess an edit: nothing changes, no tool runs.
            turn.reply.status = "llm_unavailable"
            append_step(
                turn.reply, TraceStep(tool="update_draft", status="refused", detail_code=exc.code)
            )
            turn.parts.append(render.EDIT_NEEDS_MODEL)
        else:
            turn.unavailable(exc)
        return None
    if turn.date_guard(written, [current], []):
        return None
    if body is None or body == current:
        turn.parts.append(render.EDIT_NOT_FOUND)
        return None
    return body
