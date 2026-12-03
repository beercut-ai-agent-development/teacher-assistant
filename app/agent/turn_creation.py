"""The creation branch of a turn (spec 4.5): lesson plan, slides, announcement, assignment.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from app.agent import compose, formats, render
from app.agent.drafting import (
    MIN_LESSON_MINUTES,
    assignment_body,
    base_document,
    context_sections,
    find_requirements,
    lesson_plan_body,
    points_context,
    slides_plan,
    stage_durations,
)
from app.agent.grounding import stated_dates
from app.agent.offline import LESSON_PLAN_OBJECTS, SCHEDULE_CUES
from app.agent.prompts import WEEKDAYS
from app.agent.reply import ReplyFile, TraceStep, append_step
from app.agent.tools import ToolResult
from app.drafts import DraftKind
from app.llm.client import LLMError
from app.sources.materials import Section, SectionHit, SourceRef
from app.sources.schedule import SourceUnavailable
from app.sources.text import stem_tokens

if TYPE_CHECKING:
    from app.agent.turn import Turn

# The assignment is saved last and becomes current; slides are a file, not a draft.
_CREATION_ORDER = ("lesson_plan", "slides", "announcement", "assignment")
EXAMPLE_LOOKUP_LIMIT = 20  # the sections the slides' example lookup reads: a demo course whole
_WORD = re.compile(r"\w+")
# «занятие», «пара», «урок» and the weekdays as stems: «пару» is a lesson, «параметр» is not.
_LESSON_OR_DAY_STEMS = frozenset(stem_tokens(" ".join([*LESSON_PLAN_OBJECTS, *WEEKDAYS])))


def create(turn: Turn) -> None:
    make = turn.plan.make
    schedule: ToolResult | None = None
    lessons: list[dict[str, Any]] = []
    # Slides need the lesson and the materials exactly like a lesson plan.
    if turn.plan.schedule != "none" or "lesson_plan" in make or "slides" in make:
        period = "next" if turn.plan.schedule == "none" else turn.plan.schedule
        schedule = turn.schedule(period, infer_course=True)
        lessons = schedule.data.get("lessons", []) if schedule.status == "ok" else []
    query = turn.plan.search or (lessons[0]["topic"] if lessons else turn.question)
    hits: list[SectionHit] = []
    if {"lesson_plan", "slides", "assignment"} & set(make):
        found, _ = turn.search(query)
        if found is None:
            return
        hits = found
    if turn.course is None and len(turn.courses) == 1:
        turn.course = turn.courses[0]
    course = turn.course
    if course is None:
        turn.ask_course(turn.courses)
        return
    # The course may have been settled after the schedule: only its lessons count.
    lessons = [lesson for lesson in lessons if lesson["course_id"] == course["id"]]
    lesson = lessons[0] if lessons else None
    try:
        base = base_document(hits, turn.deps.materials.document_sections)
    except SourceUnavailable:
        turn.parts.append(render.MATERIALS_UNAVAILABLE)
        return
    base_format = find_requirements(hits, base).format
    settled = formats.Settled()
    if {"lesson_plan", "slides", "assignment"} & set(make):
        # Two formats in the materials stop the turn until the teacher chooses (D5).
        # Every section the drafts may quote or pass on is settled, not only the format
        # section: without a task document the hits themselves are the requirements.
        settled = turn.settle_formats([*([] if base_format is None else [base_format]), *hits])
        if settled is None:
            return
    hits = settled.kept(hits)
    context = context_sections(hits, settled.kept(base))
    format_override = settled.override(base_format)
    for kind in _CREATION_ORDER:
        if kind not in make:
            continue
        if kind == "lesson_plan":
            go_on = _lesson_plan(turn, course, schedule, lesson, context)
        elif kind == "slides":
            go_on = _slides(turn, course, base, context, lesson, query, format_override, settled)
        elif kind == "announcement":
            go_on = _announcement(turn, course, lessons)
        else:
            go_on = _assignment(turn, course, hits, base, lesson, query, format_override)
        if not go_on:
            break
    # Publish only if every draft kind asked for was saved: else the current draft may be
    # another one than the teacher asked to publish. Slides are not a draft: a request for
    # slides alone has nothing to publish.
    drafts_asked = set(make) - {"slides"}
    if turn.plan.publish and drafts_asked and drafts_asked <= turn.saved_kinds:
        turn.publish()
    elif turn.plan.publish and not drafts_asked and turn.reply.files:
        turn.parts.append(render.NOT_PUBLISHABLE)
    if turn.draft_sources:
        turn.reply.sources = turn.draft_sources
        turn.parts.append(render.sources_block(list(enumerate(turn.draft_sources, start=1))))


def _pointed_at(turn: Turn, lesson: dict[str, Any], base: Sequence[Section]) -> bool:
    """Whether the deck is the lesson's: the question names a time or the lesson, or the
    lesson's topic shares a stem with the base document's title (without a base document: with
    the question or the plan's search).

    The question names a time with a period cue of the offline planner at the start of a word
    («следующему»), a lesson noun or a weekday as a whole stem («паре», not «параметры»), or a
    date. The plan's period is no sign: the planner marks every deck request with the next one.
    Nor is a stem the request shares with the topic when there is a base document: «SQL JOIN»
    shares «sql» with any request about SQL, and the deck is about the base document.
    """
    words = _WORD.findall(turn.question.lower().replace("ё", "е"))
    if (
        any(word.startswith(cue) for word in words for cue, _ in SCHEDULE_CUES)
        or not _LESSON_OR_DAY_STEMS.isdisjoint(stem_tokens(turn.question))
        or stated_dates(turn.question, turn.today)
    ):
        return True
    about = base[0].document_title if base else f"{turn.question} {turn.plan.search}"
    return not set(stem_tokens(about)).isdisjoint(stem_tokens(lesson["topic"]))


def _draft_group(turn: Turn, course: dict[str, str], lesson: dict[str, Any] | None) -> str | None:
    if lesson is not None:
        return lesson["group"]
    if turn.group is not None:
        return turn.group
    groups = turn.groups[course["id"]]
    return groups[0] if len(groups) == 1 else None


def _lesson_plan(
    turn: Turn,
    course: dict[str, str],
    schedule: ToolResult | None,
    lesson: dict[str, Any] | None,
    context: list[Section],
) -> bool:
    """Save the lesson plan; False if the model failed and the other drafts must wait."""
    if schedule is not None and schedule.status == "unavailable":
        turn.parts.append(render.SCHEDULE_UNAVAILABLE)
        return True
    if lesson is None:
        turn.parts.append(render.LESSON_NOT_FOUND)
        return True
    if lesson["duration_minutes"] < MIN_LESSON_MINUTES:
        turn.parts.append(render.LESSON_TOO_SHORT)
        return True
    try:
        fields = compose.lesson_plan_fields(
            turn.llm,
            lesson=lesson,
            durations=stage_durations(lesson["duration_minutes"]),
            sections=context,
            constrained=turn.constrained,
        )
    except LLMError as exc:
        turn.unavailable(exc)
        return False
    written = "\n".join(fields.model_dump().values())
    if not turn.date_guard(written, [s.text for s in context], [lesson]):
        _save(
            turn,
            course,
            "lesson_plan",
            group=lesson["group"],
            title=f"План занятия: {lesson['topic']}",
            body=lesson_plan_body(lesson, fields),
            source_anchors=[s.anchor for s in context],
        )
    return True


def _slides(
    turn: Turn,
    course: dict[str, str],
    base: list[Section],
    context: list[Section],
    lesson: dict[str, Any] | None,
    query: str,
    format_override: Section | None,
    settled: formats.Settled,
) -> bool:
    """Build the deck; False if the model failed and the other kinds must wait."""
    if lesson is not None and not _pointed_at(turn, lesson, base):
        lesson = None  # a deck on another topic: its own material names it
    try:
        points = compose.slides_points(
            turn.llm, sections=points_context(base, context), constrained=turn.constrained
        )
    except LLMError as exc:
        turn.unavailable(exc)
        return False
    lessons = [lesson] if lesson is not None else []
    if turn.date_guard("\n".join(points), [s.text for s in context], lessons):
        return True
    # The model never states points: such a point is dropped, as a review comment is.
    kept = [point for point in points if not compose.states_points(point)]
    if len(kept) < len(points):
        turn.parts.append(render.SLIDES_POINTS_REJECTED)
    if lesson is not None:
        topic = lesson["topic"]
    else:
        topic = base[0].document_title if base else query
    group = _draft_group(turn, course, lesson)

    def lookup(words: str) -> list[Section | SectionHit]:
        # The server's own lookup of an example in the course: to the store, not through a
        # tool, so the trace keeps its steps (like the format lookup). Its hits pass the same
        # format filter as the search's: a rejected section is never shown again (D5).
        try:
            hits = turn.deps.materials.search(
                course_ids=[course["id"]], query=words, limit=EXAMPLE_LOOKUP_LIMIT
            )
        except SourceUnavailable:
            return []
        return settled.kept(hits)

    deck, quoted = slides_plan(
        topic=topic,
        course_title=course["title"],
        group=group,
        base_sections=base,
        context=context,
        points=kept,
        format_override=format_override,
        search=query,
        lookup=lookup,
    )
    result = turn.tool(
        "export_presentation",
        course=course["id"],
        group=group,
        template=turn.presentation_template,
        plan=deck.model_dump(),
        source_anchors=[s.anchor for s in quoted],
    )
    if result.status != "ok" or result.file_id is None:
        turn.parts.append(render.tool_problem(result))
        return True
    name = result.data["name"]
    turn.reply.files.append(
        ReplyFile(
            id=result.file_id,
            name=name,
            kind="pptx",
            size=result.data["size"],
            url=f"/api/files/{result.file_id}",
        )
    )
    turn.parts.append(render.slides_ready(name, result.data["slides"]))
    _add_sources(turn, result.sources)
    return True


def _announcement(turn: Turn, course: dict[str, str], lessons: list[dict[str, Any]]) -> bool:
    group = _draft_group(turn, course, None)
    try:
        body = compose.announcement(
            turn.llm,
            request=turn.question,
            course_title=course["title"],
            group=group,
            lessons=lessons,
        )
    except LLMError as exc:
        if exc.code != "needs_model":
            turn.unavailable(exc)
            return False
        # The offline stand-in has no text to announce: ask for it, the other kinds go on.
        turn.reply.status = "llm_unavailable"
        append_step(
            turn.reply, TraceStep(tool="save_draft", status="refused", detail_code=exc.code)
        )
        turn.parts.append(render.ANNOUNCEMENT_NEEDS_TEXT)
        return True
    if not turn.date_guard(body, [], lessons):
        _save(
            turn,
            course,
            "announcement",
            group=group,
            title=f"Объявление для группы {group}" if group else "Объявление",
            body=body,
            deadline=turn.plan.deadline or None,
        )
    return True


def _assignment(
    turn: Turn,
    course: dict[str, str],
    hits: list[SectionHit],
    base: list[Section],
    lesson: dict[str, Any] | None,
    query: str,
    format_override: Section | None,
) -> bool:
    requirements = find_requirements(hits, base, format_override=format_override)
    quoted = requirements.sections
    topic = lesson["topic"] if lesson else query
    title = requirements.document_title or f"Задание: {topic}"
    suggestions: str | None = None
    note: str | None = None
    try:
        written = compose.suggestions(turn.llm, title=title, sections=quoted)
    except LLMError as exc:
        turn.reply.status = "llm_unavailable"
        note = render.SUGGESTIONS_SKIPPED.format(code=exc.code)
    else:
        if turn.ungrounded(written, [s.text for s in quoted], []):
            note = render.SUGGESTIONS_SKIPPED_DATES
        else:
            suggestions = written
    _save(
        turn,
        course,
        "assignment",
        group=_draft_group(turn, course, lesson),
        title=title,
        body=assignment_body(requirements, suggestions),
        deadline=turn.plan.deadline or None,
        source_anchors=[s.anchor for s in quoted],
    )
    if note is not None:
        turn.parts.append(note)
    return True


def _save(
    turn: Turn,
    course: dict[str, str],
    kind: str,
    *,
    group: str | None,
    title: str,
    body: str,
    **extra: Any,
) -> None:
    result = turn.tool(
        "save_draft",
        kind=kind,
        course=course["id"],
        group=group,
        title=title,
        body=body,
        **extra,
    )
    if result.status != "ok" or result.draft_id is None:
        turn.parts.append(render.tool_problem(result))
        return
    draft = turn.show_saved(result.draft_id)
    if draft.kind == DraftKind.ASSIGNMENT and draft.current.deadline is None:
        turn.parts.append(render.DEADLINE_MISSING)
    turn.saved_kinds.add(kind)
    _add_sources(turn, result.sources)


def _add_sources(turn: Turn, sources: Sequence[SourceRef]) -> None:
    """Add the sources of a saved draft or a built file, each anchor once."""
    seen = {source.anchor for source in turn.draft_sources}
    for source in sources:
        if source.anchor not in seen:
            seen.add(source.anchor)
            turn.draft_sources.append(source)
