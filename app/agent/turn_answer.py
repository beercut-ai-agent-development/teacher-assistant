"""The answer branch of a turn (spec 4.4): schedule, an answer from the found sections, small talk.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply. What the
model says beyond the sections is labelled as general knowledge (R3.4), and a citation stays only
where its section supports the claim (R3.3).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from app.agent import compose, render
from app.agent.grounding import asks_deadline, stated_dates
from app.agent.plan import asks_to_create
from app.llm.client import LLMError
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
        # A follow-up keeps the course of the conversation, and a request to make up questions
        # or examples takes any course that has the topic. An empty search under a schedule adds
        # nothing; alone it gets a general answer.
        hits, status = turn.search(
            turn.plan.search,
            empty_text="",
            keep_course=True,
            any_course=asks_to_create(turn.question),
        )
        if hits is not None:
            _answer_from(turn, hits, lessons)
        elif status == "empty" and period == "none":
            _general_answer(turn)


def _course_title(turn: Turn) -> str | None:
    return None if turn.course is None else turn.course["title"]


def _chat_context(turn: Turn) -> str:
    return compose.chat_context(
        turn.today, [(c["title"], turn.groups[c["id"]]) for c in turn.courses]
    )


def _beyond_materials(turn: Turn, text: str) -> None:
    """A labelled answer from general knowledge with the hint to add the material."""
    turn.parts += [
        render.not_in_materials(_course_title(turn)),
        text,
        render.GENERAL_KNOWLEDGE,
        render.ADD_MATERIALS_HINT,
    ]


def _general_answer(turn: Turn) -> None:
    """The search found nothing: the model answers from general knowledge (one more request)."""
    history = turn.deps.conversations.history(turn.cid, limit=compose.CHAT_HISTORY_LIMIT)
    try:
        text = compose.general_answer(turn.llm, history=history, context=_chat_context(turn))
    except LLMError:
        turn.reply.status = "llm_unavailable"
        turn.parts.append(render.materials_empty(turn.plan.search, _course_title(turn)))
        return
    before, after = compose.split_general(text)
    _beyond_materials(turn, compose.renumber_citations(_joined(before, after), []))


def _joined(*texts: str | None) -> str:
    return "\n\n".join(text for text in texts if text)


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
    # Each [n] stays only where section n says the claim before it; the model marks what it
    # says beyond the sections, and an uncited text is judged sentence by sentence.
    section_texts = [f"{hit.document_title} {hit.section_title}\n{hit.text}" for hit in hits]
    grounded, general = compose.split_general(text)
    grounded, unsupported = compose.drop_unsupported(grounded, section_texts)
    # The clients open the text's [k] as `reply.sources[k - 1]`: the cited sections are numbered
    # 1..k in order of first citation, in the text, the block and the sources alike.
    cited = compose.cited_numbers(grounded, len(hits))
    if grounded and not cited:
        # The sections that say the uncited text are its sources; too short a text to judge
        # keeps the first section, as before.
        cited, share = compose.supporting(grounded, section_texts)
        if share is None:
            cited = [1]
        elif share < compose.GROUNDED_SHARE:
            grounded, general = "", _joined(grounded, general)
        else:
            unsupported = unsupported or share < 1
    general = compose.renumber_citations(general, []) if general else None
    grounded = compose.renumber_citations(grounded, cited)
    # The guard reads the text as shown. New numbers inside brackets change no date it reads,
    # but a dropped number can join one: «27 [9] декабря».
    if turn.ungrounded(_joined(grounded, general), [hit.text for hit in hits], lessons):
        _fallback(turn, render.DATE_GUARD_NOTE, hits)
        return
    if not grounded:
        if general:
            _beyond_materials(turn, general)
        else:  # the model wrote nothing but numbers and marks
            _fallback(turn, render.LLM_FALLBACK_NOTE.format(code="bad_response"), hits)
        return
    sources = [hits[n - 1].ref() for n in cited]
    turn.parts += [grounded, *([general] if general else [])]
    if general or unsupported:
        turn.parts.append(render.PARTLY_GENERAL)
    elif asks_to_create(turn.question):
        turn.parts.append(render.SUGGESTED_WORDING)  # R4.2: new wording is a suggestion
    if sources:
        turn.parts.append(render.sources_block(list(enumerate(sources, start=1))))
    turn.reply.sources = sources


def small_talk(turn: Turn) -> None:
    """A chat reply over both sides of the conversation; facts in it carry the label."""
    history = turn.deps.conversations.history(turn.cid, limit=compose.CHAT_HISTORY_LIMIT)
    try:
        text = compose.small_talk(turn.llm, history=history, context=_chat_context(turn))
    except LLMError as exc:
        turn.unavailable(exc)
        return
    before, after = compose.split_general(text)
    # No sections reach the chat, so a number in its reply cites nothing.
    turn.parts.append(compose.renumber_citations(_joined(before, after), []))
    if after is not None:
        turn.parts.append(render.GENERAL_KNOWLEDGE)
