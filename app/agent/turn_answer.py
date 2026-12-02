"""The answer branch of a turn (spec 4.4): schedule, an answer from the found sections, small talk.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from app.agent import compose, render
from app.agent.grounding import asks_deadline, stated_dates
from app.llm.client import ChatMessage, LLMError
from app.sources.materials import SectionHit

if TYPE_CHECKING:
    from app.agent.turn import Turn


def _fallback(turn: Turn, note: str, hits: Sequence[SectionHit]) -> None:
    turn.parts.append(render.sections_fallback(note, hits))
    turn.reply.sources = [hit.ref() for hit in hits[: render.FALLBACK_SECTIONS]]


def answer(turn: Turn) -> None:
    lessons: list[dict[str, Any]] = []
    period = turn.plan.schedule
    if period != "none":
        course_title = None if turn.course is None else turn.course["title"]
        # The answer does not narrow the search to a course the teacher did not name.
        result = turn.schedule(period, infer_course=False)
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
        hits, _ = turn.search(turn.plan.search)
        if hits is not None:
            _answer_from(turn, hits, lessons)


def _answer_from(turn: Turn, found: list[SectionHit], lessons: list[dict[str, Any]]) -> None:
    settled = turn.settle_formats(found)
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
    # The clients open the text's [k] as `reply.sources[k - 1]`: the cited sections are numbered
    # 1..k in order of first citation, in the text, the block and the sources alike.
    cited = compose.cited_numbers(text, len(hits))
    text = compose.renumber_citations(text, cited)
    # The guard reads the text as shown. New numbers inside brackets change no date it reads,
    # but a dropped number can join one: «27 [9] декабря».
    if turn.ungrounded(text, [hit.text for hit in hits], lessons):
        _fallback(turn, render.DATE_GUARD_NOTE, hits)
        return
    sources = [hits[n - 1].ref() for n in cited or [1]]
    turn.parts += [text, render.sources_block(list(enumerate(sources, start=1)))]
    turn.reply.sources = sources


def small_talk(turn: Turn) -> None:
    # The teacher's messages only: the assistant's replies quote materials and drafts.
    history = [
        ChatMessage(role="user", content=text)
        for text in turn.deps.conversations.user_texts(turn.cid)
    ]
    try:
        turn.parts.append(compose.small_talk(turn.llm, history=history))
    except LLMError as exc:
        turn.unavailable(exc)
