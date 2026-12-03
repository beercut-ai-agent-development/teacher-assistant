"""The answer branch of a turn (spec 4.4): schedule, an answer from the found sections, small talk.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply. What the
model says beyond the sections is labelled as general knowledge (R3.4), and a citation stays only
where its section supports the claim (R3.3).
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

from app.agent import compose, render
from app.agent.grounding import asks_deadline, stated_dates
from app.agent.plan import (
    TurnPlan,
    asks_capabilities,
    asks_for_composition,
    asks_live_data,
    asks_to_create,
    is_greeting_or_thanks,
    opens_with_greeting,
)
from app.llm.client import LLMError
from app.sources.materials import SectionHit
from app.sources.text import QUERY_FILLER_STEMS, stem_tokens

if TYPE_CHECKING:
    from app.agent.turn import Turn

# A search under a schedule question that names only the lesson, its time and place and the
# group asks nothing more: it is not run, and the schedule is the answer. Any other word is a
# question of its own (M2).
_SCHEDULE_STEMS = frozenset(
    stem_tokens(
        "пара пары пар занятие занятия занятий урок расписание сегодня завтра неделя неделе"
        " следующая следующее следующий ближайшая ближайшее ближайший когда группа группы"
        " во сколько лекция лекции лекций практика практики практик семинар семинары семинара"
        " лабораторная лабораторные лабораторной лабораторная работа предмет предметы предмета"
        " дисциплина дисциплины аудитория аудитории аудиторию кабинет кабинете кабинета начало"
        " начала начинается начнется начинаются время какой какая какое каком где"
    )
)
# A chat reply this short says nothing to check: «Пожалуйста! Обращайтесь».
_SHORT_REPLY_WORDS = 10
# The chat's short unmarked answer to a short greeting («Привет! Как настроение?») is social.
_GREETING_REPLY_WORDS = 40
# A date the chat states this long before today is history, not a deadline it made up.
_HISTORY_DAYS = 366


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
    if turn.plan.search and (period == "none" or _beyond_schedule(turn)):
        # A follow-up keeps the course of the conversation, and a request to make up questions
        # or examples takes any course that has the topic. An empty search gets a general answer.
        hits, status = turn.search(
            turn.plan.search,
            empty_text="",
            keep_course=True,
            any_course=asks_to_create(turn.question),
        )
        if hits is not None:
            _answer_from(turn, hits, lessons)
        elif status == "empty":
            _general_answer(turn)


def for_chat(plan: TurnPlan, text: str) -> TurnPlan:
    """A request to compose («напиши стих»), live data («погода») or the assistant itself
    («что ты умеешь?») is chat whatever the planner put in `search`: the materials have nothing
    on it, and the teacher gets no hint to add any."""
    if plan.make or plan.edit or plan.deadline or plan.publish or not plan.search:
        return plan
    if asks_for_composition(text) or asks_live_data(text) or asks_capabilities(text):
        return plan.model_copy(update={"search": ""})
    return plan


def _beyond_schedule(turn: Turn) -> bool:
    """Whether the search under a schedule question has words beyond the lesson, the group and
    the course: «что почитать про нормализацию» is a question of its own."""
    scope = [group for groups in turn.groups.values() for group in groups]
    scope += [course["title"] for course in turn.courses]
    known = _SCHEDULE_STEMS | QUERY_FILLER_STEMS | set(stem_tokens(" ".join(scope)))
    return not known.issuperset(stem_tokens(turn.plan.search))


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
    """The search found nothing: the model answers from general knowledge (one more request).

    A deadline is never guessed: the server's text stays, with no request.
    """
    empty = render.materials_empty(turn.plan.search, _course_title(turn))
    if asks_deadline(turn.question):
        turn.parts.append(empty)
        return
    history = turn.deps.conversations.history(turn.cid, limit=compose.CHAT_HISTORY_LIMIT)
    try:
        text = compose.general_answer(
            turn.llm,
            history=history,
            context=_chat_context(turn),
            quiz=asks_to_create(turn.question),
        )
    except LLMError as exc:
        turn.reply.status = "llm_unavailable"
        turn.parts.append(empty)
        if exc.code != "needs_model":  # the offline stand-in has no general knowledge
            turn.parts.append(render.GENERAL_UNAVAILABLE.format(code=exc.code))
        return
    before, after = compose.split_general(text)
    shown = compose.without_asides(_joined(before, after), general=True)
    shown = compose.without_citations(compose.without_points(shown))
    if not shown:  # nothing but the absence the server has already stated
        turn.parts.append(empty)
    elif _invented_dates(turn, shown):
        turn.parts += [render.not_in_materials(_course_title(turn)), render.DATE_GUARD_CHAT]
    else:
        _beyond_materials(turn, shown)


def _invented_dates(turn: Turn, text: str) -> set[date]:
    """Dates of a reply with no sources that neither the teacher's messages nor today state; a
    date of history («12 апреля 1961») is no deadline."""
    since = turn.today - timedelta(days=_HISTORY_DAYS)
    return {day for day in turn.ungrounded(text, [], []) if day > since}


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
    deadline = asks_deadline(turn.question)
    if deadline and not any(stated_dates(hit.text, turn.today) for hit in hits):
        facts.append(render.DEADLINE_ABSENT)
        turn.parts.append(render.DEADLINE_ABSENT)
    try:
        text = compose.answer(
            turn.llm,
            question=turn.question,
            sections=hits,
            facts=facts,
            lessons=lessons,
            quiz=asks_to_create(turn.question),
        )
    except LLMError as exc:
        turn.reply.status = "llm_unavailable"
        _fallback(turn, render.LLM_FALLBACK_NOTE.format(code=exc.code), hits)
        return
    # Each [n] stays only where section n says the claim before it; the model marks what it
    # says beyond the sections, and an uncited text is judged sentence by sentence. The words of
    # a section's title, of the course names and of the query show no support.
    titles = [f"{hit.document_title} {hit.section_title}" for hit in hits]
    section_texts = [f"{title}\n{hit.text}" for title, hit in zip(titles, hits, strict=True)]
    common = [*(course["title"] for course in turn.courses), turn.plan.search]
    headings = [f"{hit.document_title} — {hit.section_title}" for hit in hits]
    grounded, general = compose.split_general(text)
    grounded = compose.without_asides(grounded, headings)
    if general is not None:
        general = compose.without_points(compose.without_asides(general, headings, general=True))
    if deadline:
        general = None  # a deadline, unlike an explanation, is never guessed
    # A number the model gave stays only where its section supports the claim; no other section
    # takes its place (I1), unless a choice removed a section and so shifted the numbers.
    shifted = [hit.anchor for hit in hits] != [hit.anchor for hit in found]
    grounded, unsupported = compose.drop_unsupported(
        grounded, section_texts, common, titles, shifted=shifted
    )
    # The clients open the text's [k] as `reply.sources[k - 1]`: the cited sections are numbered
    # 1..k in order of first citation, in the text, the block and the sources alike.
    cited = compose.cited_numbers(grounded, len(hits))
    if grounded and not cited and not unsupported:
        # An uncited text: each sentence a section says gets its number (R3.3); too short a
        # text to judge keeps the first section, as before.
        grounded, share = compose.cite_supported(grounded, section_texts, common, titles)
        cited = [1] if share is None else compose.cited_numbers(grounded, len(hits))
    if deadline:
        # Beside a deadline, a sentence no section supports is a guess: it goes (I3, S4).
        # Cited sentences stay, so the cited sections do not change.
        grounded = compose.without_unsupported_uncited(grounded, section_texts, common, titles)
        unsupported = False
    unsupported = unsupported or compose.unsupported_uncited(
        grounded, section_texts, common, titles
    )
    general = compose.without_citations(general) if general else None
    grounded = compose.renumber_citations(grounded, cited, len(hits))
    # The guard reads the text as shown. New numbers inside brackets change no date it reads,
    # but a dropped number can join one: «27 [9] декабря».
    if turn.ungrounded(_joined(grounded, general), [hit.text for hit in hits], lessons):
        _fallback(turn, render.DATE_GUARD_NOTE, hits)
        return
    if not grounded:
        if general:  # the model's mark opens the answer: the sections do not give it
            _beyond_materials(turn, general)
        elif not deadline or render.DEADLINE_ABSENT not in facts:
            # Nothing left to show (numbers, headings, remarks, a guess): the sections are.
            _fallback(turn, render.RETELLING_EMPTY_NOTE, hits)
        return  # for a deadline the materials do not state, the server's text is the answer
    # A text the heuristic does not support stays, labelled: it may retell a covered topic in
    # other words, so the reply does not say the materials lack it.
    sources = [hits[n - 1].ref() for n in cited]
    turn.parts += [grounded, *([general] if general else [])]
    if general or unsupported:
        # With no source left, all of it is general knowledge.
        turn.parts.append(render.PARTLY_GENERAL if sources else render.GENERAL_KNOWLEDGE)
    elif asks_to_create(turn.question):
        turn.parts.append(render.SUGGESTED_WORDING)  # R4.2: new wording is a suggestion
    if sources:
        turn.parts.append(render.sources_block(list(enumerate(sources, start=1))))
    turn.reply.sources = sources


def small_talk(turn: Turn) -> None:
    """A chat reply over both sides of the conversation, labelled unless it only greets, thanks
    or is too short to say anything; «что ты умеешь?» gets the server's text, no request."""
    if asks_capabilities(turn.question):
        turn.parts.append(render.CAPABILITIES)
        return
    history = turn.deps.conversations.history(turn.cid, limit=compose.CHAT_HISTORY_LIMIT)
    try:
        text = compose.small_talk(
            turn.llm,
            history=history,
            context=_chat_context(turn),
            creative=asks_for_composition(turn.question),
        )
    except LLMError as exc:
        turn.unavailable(exc)
        return
    before, after = compose.split_general(text)
    # No sections reach the chat, so a number in its reply cites nothing.
    shown = compose.without_citations(_joined(before, after))
    if not shown:
        turn.unavailable(LLMError("bad_response"))
        return
    if _invented_dates(turn, shown):
        turn.parts.append(render.DATE_GUARD_CHAT)
        return
    turn.parts.append(shown)
    # Written text (a poem, a joke) is always labelled, however short, and a request for it is
    # no greeting: «Привет! Расскажи анекдот про SQL» (R4.2).
    if after is not None or asks_for_composition(turn.question):
        turn.parts.append(render.GENERAL_KNOWLEDGE)
        return
    words = len(re.findall(r"\w+", shown))
    greeting = opens_with_greeting(turn.question) and words <= _GREETING_REPLY_WORDS
    social = is_greeting_or_thanks(turn.question) or greeting or shown == render.CAPABILITIES
    if not (social or words < _SHORT_REPLY_WORDS):
        turn.parts.append(render.GENERAL_KNOWLEDGE)
