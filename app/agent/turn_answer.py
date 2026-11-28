"""The answer branch of a turn (spec 4.4): schedule, an answer from the found sections, small talk.

Every function takes the turn (`app.agent.turn._Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from app.agent import compose, render
from app.agent.grounding import asks_deadline, stated_dates
from app.llm.client import ChatMessage, LLMError
from app.sources.materials import SectionHit

if TYPE_CHECKING:
    from app.agent.turn import _Turn


def _fallback(turn: _Turn, note: str, hits: Sequence[SectionHit]) -> None:
    turn.parts.append(render.sections_fallback(note, hits))
    turn.reply.sources = [hit.ref() for hit in hits[: render.FALLBACK_SECTIONS]]


def answer(turn: _Turn) -> None:
    lessons: list[dict[str, Any]] = []
    period = turn.plan.schedule
    if period != "none":
        course_title = None if turn.course is None else turn.course["title"]
        # The answer does not narrow the search to a course the teacher did not name.
        result = turn._schedule(period, infer_course=False)
        if result.status == "ok":
            lessons = result.data["lessons"]
            turn.parts.append(
                render.schedule_block(
                    period,
                    lessons,
                    today=turn.today,
                    course_title=course_title,
                    group=turn.group,
                )
            )
        elif result.status == "empty":
            turn.parts.append(
                render.schedule_empty(
                    period, today=turn.today, course_title=course_title, group=turn.group
                )
            )
        else:
            turn.parts.append(render.tool_problem(result))
    if turn.plan.search:
        hits = turn._search(turn.plan.search)
        if hits is not None:
            _answer_from(turn, hits, lessons)


def _answer_from(turn: _Turn, found: list[SectionHit], lessons: list[dict[str, Any]]) -> None:
    settled = turn._settle_formats(found)
    if settled is None:
        return  # the conflict question ends the turn without a model request
    # A rejected section reaches neither the model nor the sources.
    hits = settled.kept(found)
    facts = [render.chosen_requirement(title) for title in settled.titles()]
    turn.parts += facts
    if asks_deadline(turn.question) and not any(stated_dates(hit.text, turn.today) for hit in hits):
        facts.append(render.DEADLINE_ABSENT)
        turn.parts.append(render.DEADLINE_ABSENT)
    try:
        text = compose.answer(
            turn.llm, question=turn.question, sections=hits, facts=facts, lessons=lessons
        )
    except LLMError as exc:
        turn.reply.status = "llm_unavailable"
        _fallback(turn, render.LLM_FALLBACK_NOTE.format(code=exc.code), hits)
        return
    if turn._ungrounded(text, [hit.text for hit in hits], lessons):
        _fallback(turn, render.DATE_GUARD_NOTE, hits)
        return
    numbered = [(n, hits[n - 1].ref()) for n in compose.cited_numbers(text, len(hits)) or [1]]
    turn.parts += [text, render.sources_block(numbered)]
    turn.reply.sources = [ref for _, ref in numbered]


def small_talk(turn: _Turn) -> None:
    # The teacher's messages only: the assistant's replies quote materials and drafts.
    history = [
        ChatMessage(role="user", content=text)
        for text in turn.deps.conversations.user_texts(turn.cid)
    ]
    try:
        turn.parts.append(compose.small_talk(turn.llm, history=history))
    except LLMError as exc:
        turn._unavailable(exc)
