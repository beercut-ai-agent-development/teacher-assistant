"""The current draft's branch of a turn (spec 4.6): an edit, a deadline, a publication.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from app.agent import compose, render
from app.agent.drafting import (
    insert_addition,
    kept_lines,
    numbered_lines,
    own_segments,
    quote_at,
    quotes,
    repeated_lines,
    replace_line,
    replace_segments,
    replace_text,
    unquoted,
)
from app.agent.plan import asks_to_add, replacement_request
from app.agent.reply import TraceStep, append_step
from app.drafts import Draft, DraftKind
from app.llm.client import LLMError

if TYPE_CHECKING:
    from app.agent.turn import Turn

# «Сделай короче», «сократи», «покороче», «кратко», «сожми»; not «сжатие» or a quoted «Кратко».
_SHORTEN_STEMS = ("короч", "покороч", "сократ", "укорот", "сожм", "кратк", "лаконичн", "компактн")
_SHORTEN_WORDS = frozenset({"коротко", "сжато", "сжатее", "сжать", "сжатый", "сжатым", "сжатой"})
_WORD = re.compile(r"\w+")
# The quoted blocks a request to shorten may name: «Сократи условие» names only a quote.
_QUOTE_NAMES = {
    "Условие": re.compile(r"(?<!\w)услови"),
    "Формат сдачи": re.compile(r"(?<!\w)формат\w*\s+сдач"),
    "Критерии и шкала": re.compile(r"(?<!\w)(?:критери|шкал)"),
    "Требования из материалов курса": re.compile(r"(?<!\w)требовани"),
}
# A quote named to keep it: «Сделай короче, но критерии оставь как есть».
_KEEP = re.compile(
    r"(?<!\w)(?:оставь|оставьте|сохрани|сохраните|не\s+трогай|не\s+трогайте|не\s+меняй"
    r"|не\s+меняйте|как\s+есть|без\s+изменений)(?!\w)"
)
_CLAUSE = re.compile(
    r"[,.;!?\n]|(?<!\w)но(?!\w)|(?<!\w)и(?=\s+(?:не\s+трогай|не\s+меняй|оставь|сохрани))"
)
# Kinds shortened as a whole, the quotes from the materials aside. A lesson plan (its minutes)
# and feedback (its points) are shortened one line at a time.
_SHORTENED_WHOLE = frozenset({DraftKind.ASSIGNMENT, DraftKind.ANNOUNCEMENT})


def current_draft_work(turn: Turn) -> None:
    draft = turn.current_draft()
    if draft is None:
        if turn.plan.publish:
            turn.publish()
        else:
            turn.parts.append(render.NO_DRAFT)
        return
    body: str | None = None
    note: str | None = None
    if turn.plan.edit:
        edited = _edited(turn, draft)
        if edited is None:
            return
        body, note = edited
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
        if note is not None:
            turn.parts.append(note)
    if turn.edit_set_aside:
        turn.parts.append(render.REVIEW_EDIT_SET_ASIDE)
    if turn.plan.publish:
        turn.publish()


def _edited(turn: Turn, draft: Draft) -> tuple[str, str | None] | None:
    """The new body of an edit and a note about it; the server applies it, so the rest stays
    verbatim.

    None (with the reply part added) when the edit stops the turn.
    """
    current = draft.current.body
    sources = {ref.title for ref in draft.current.sources}
    request = turn.question
    replacement = replacement_request(request)
    named = None if replacement is None else replace_text(current, *replacement)
    shorter = _asks_to_shorten(request)
    note = None
    try:
        if asks_to_add(request):
            written = compose.addition(turn.llm, request=request, body=current)
            body: str | None = insert_addition(current, written)
        elif named is not None:
            written, body = "", named  # the teacher's own words: no model, no date guard
        elif shorter and draft.kind in _SHORTENED_WHOLE:
            shortened = _shortened(turn, current, sources)
            if shortened is None:
                return None
            written, body, note = shortened
        else:
            edit = compose.revision(
                turn.llm,
                request=request,
                lines=numbered_lines(current),
                constrained=turn.constrained,
            )
            refusal = _line_edit_refusal(current, sources, edit.line, edit.text, shorter=shorter)
            if refusal is not None:
                turn.parts.append(refusal)
                return None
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
    return body, note


def _asks_to_shorten(request: str) -> bool:
    words = _WORD.findall(unquoted(request).lower().replace("ё", "е"))
    return any(word in _SHORTEN_WORDS or word.startswith(_SHORTEN_STEMS) for word in words)


def _quotes_named(request: str, headers: list[str]) -> list[str]:
    """The quotes of the draft a request to shorten names, unless it names its own text too
    or names them to keep them («условие не трогай»)."""
    text = unquoted(request).lower().replace("ё", "е")
    if "предложени" in text:
        return []
    clauses = [clause for clause in _CLAUSE.split(text) if not _KEEP.search(clause)]
    return [
        header
        for header in headers
        if any(_QUOTE_NAMES[header].search(clause) for clause in clauses)
    ]


def _line_edit_refusal(
    current: str, sources: set[str], number: int, text: str, *, shorter: bool
) -> str | None:
    """Why a one-line edit cannot be applied, or None.

    A quoted line stays as the materials say it; a new line that repeats other lines would
    leave them twice (the model wrote a whole list into one line); a request to shorten needs
    a shorter line.
    """
    quote = quote_at(current, number, sources)
    if quote is not None:
        return render.edit_of_a_quote(quote.source)
    lines = numbered_lines(current)
    others = [line for n, line in enumerate(lines, start=1) if n != number]
    if text and repeated_lines(text, others):
        return render.EDIT_REPEATS
    if shorter and (number == 0 or len(text) >= len(lines[number - 1])):
        return render.SHORTEN_FAILED
    return None


def _shortened(turn: Turn, current: str, sources: set[str]) -> tuple[str, str, str | None] | None:
    """The model's text, the shorter body and a note: only the draft's own text is shortened.

    Quotes from the materials and the server's lines stay verbatim. None (with the reply part
    added) when nothing can be shortened or the result is not shorter.
    """
    quoted = [quote.header for quote in quotes(current, sources)]
    if named := _quotes_named(turn.question, quoted):
        turn.parts.append(render.shorten_only_quotes(named, whole_draft=False))
        return None
    segments = own_segments(current, sources)
    if not segments:
        turn.parts.append(render.shorten_only_quotes(quoted) if quoted else render.SHORTEN_FAILED)
        return None
    lines = current.splitlines()
    texts = compose.shortened(
        turn.llm,
        request=turn.question,
        texts=["\n".join(lines[s.start : s.stop]) for s in segments],
    )
    if texts is None:
        turn.parts.append(render.SHORTEN_BAD_FORMAT)
        return None
    written = "\n".join(texts)
    if turn.date_guard(written, [current], []):
        return None
    if repeated_lines(written, [lines[index] for index in kept_lines(current, sources)]):
        turn.parts.append(render.SHORTEN_REPEATS)
        return None
    body = replace_segments(current, segments, texts)
    if len(body) >= len(current):
        turn.parts.append(render.SHORTEN_FAILED)
        return None
    return "", body, render.quotes_kept(quoted) if quoted else None
