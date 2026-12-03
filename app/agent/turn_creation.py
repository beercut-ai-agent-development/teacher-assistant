"""The creation branch of a turn (spec 4.5): lesson plan, slides, announcement, assignment.

Every function takes the turn (`app.agent.turn.Turn`) and adds its parts to the reply.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.agent import compose, formats, render
from app.agent.drafting import (
    DECK_FRAME_SLIDES,
    DECK_MAX_SLIDES,
    DECK_MIN_SLIDES,
    MIN_LESSON_MINUTES,
    SuggestedDeck,
    assignment_body,
    base_document,
    context_sections,
    find_requirements,
    lesson_plan_body,
    points_context,
    slides_plan,
    stage_durations,
    suggested_deck_plan,
    suggested_plan_note,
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
NEAREST_LESSONS = 3  # the lessons named when the day the teacher named has none
_WORD = re.compile(r"\w+")
# A word as the teacher wrote it, with its inner hyphen or plus: «SQL-инъекции», «C++».
_TOKEN = re.compile(r"\w(?:[\w+#-]*[\w+#])?")
# «занятие», «пара», «урок» and the weekdays as stems: «пару» is a lesson, «параметр» is not.
_LESSON_OR_DAY_STEMS = frozenset(stem_tokens(" ".join([*LESSON_PLAN_OBJECTS, *WEEKDAYS])))
_WEEKDAY_STEMS = {stem_tokens(day)[0]: index for index, day in enumerate(WEEKDAYS)}
# A weekday names the day after one of these: «на пятницу», «в среду», «к пятнице».
_DAY_PREPOSITIONS = frozenset({"в", "во", "на", "к", "ко"})
# «сегодня», «завтра», «послезавтра» and their adjectives («к завтрашнему занятию»).
_RELATIVE_DAYS = (("послезавтра", 2), ("завтра", 1), ("сегодня", 0))
# Words of a request that name no topic: what to make and of what, when, for whom, the parts
# of a course. Their stems, with the weekdays and the months, are left out of the topic.
_NOT_TOPIC_WORDS = """
презентация презентации презентацию презентацией преза презу презы презе презой презка презку
презки презух презуху слайд слайды слайдов слайдам слайдами пример примеры примерами примеров
лекция лекции лекцию практика практики практику практическое практической практическую
задание задания заданию тема темы теме тему курс курса курсу курсе top топ план плана планы
занятие занятия занятию занятий пара пары паре пару урок урока уроку материал материалы
материалам материалов сделай сделайте сделать подготовь подготовьте подготовить создай
создайте создать составь составьте составить напиши напишите написать нужна нужен нужно
нужны хочу собери собрать покажи дай про нему него ним них неё ней это этот эта эту этого
этой сегодня завтра послезавтра неделя неделю недели ближайшее ближайшему ближайший
ближайшую ближайшей следующее следующему следующий следующую следующей группа группы группе
группу студент студенты студентов критерии баллы балл срок сроки сдача сдачи формат pptx ppt
файл файлы минут минуты час часа введение основы обзор январь февраль март апрель май июнь
июль август сентябрь октябрь ноябрь декабрь января февраля марта апреля мая июня июля августа
сентября октября ноября декабря
"""
_NOT_TOPIC_STEMS = frozenset(stem_tokens(" ".join([_NOT_TOPIC_WORDS, *WEEKDAYS])))
# A word that may follow the topic and belongs to it: «OWASP Top 10».
_TOPIC_SUFFIX_STEMS = frozenset({"top", "топ"})
# The teacher named the lesson: by its day, by a time word, by its topic, or the planner did.
_POINTED = frozenset({"day", "cue", "topic", "period"})
# «на 10 слайдов», «десять слайдов»: the slide count the teacher names.
_SLIDE_COUNT = re.compile(r"(?<![\w.,])(\w+)\s+слайд", re.IGNORECASE)
_COUNT_WORDS = {
    word: number
    for number, word in enumerate(
        "один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать"
        " тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать"
        " девятнадцать двадцать".split(),
        start=1,
    )
}


@dataclass(frozen=True)
class Topic:
    """What the teacher asked about: from the planner's search (it maps slang to terms), else
    from the question."""

    stems: frozenset[str]  # no command, time, group or course word, no digit
    phrase: str  # the words of those stems as written, with a «Top 10» after them
    named: bool  # a topic other than the course itself: «агрегация», not «базы данных»
    from_search: bool


@dataclass
class _Lessons:
    """The lessons the turn found for a lesson plan or a deck, and how the lesson was named."""

    schedule: ToolResult | None = None
    lessons: list[dict[str, Any]] = field(default_factory=list)
    by: str = "none"  # day, cue (a time word), period (the planner's), next
    missing_day: date | None = None  # the named day, when it has no lesson


@dataclass(frozen=True)
class _Asked:
    topic: Topic
    relevant: bool  # the materials found are about the topic
    pointed: bool  # the teacher named the lesson
    missing_day: bool


def create(turn: Turn) -> None:
    make = turn.plan.make
    topic = requested_topic(turn)
    found = _find_lessons(turn, topic)
    schedule, lessons = found.schedule, found.lessons
    lesson, by = _choose(lessons, topic, found.by)
    if found.missing_day is not None:
        _say_day_without_lessons(turn, found.missing_day)
        if not set(make) - {"lesson_plan"}:
            return
    # The lesson the teacher named settles the course before the search; so does the next
    # lesson of a lesson plan, as it always did. The next lesson of a deck does not.
    if turn.course is None and lesson is not None:
        if by in _POINTED - {"period"} or (by == "next" and "lesson_plan" in make):
            turn.course = turn.course_by_id(lesson["course_id"])
    query, about = _query(turn, topic, lesson, by)
    hits: list[SectionHit] = []
    relevant = True
    if {"lesson_plan", "slides", "assignment"} & set(make):
        course_before = turn.course
        # An assignment quotes the materials: nothing found ends the turn as before.
        on_topic = "assignment" not in make
        found_hits, _ = turn.search(query, allow_empty=on_topic)
        if found_hits is None:
            return
        hits = found_hits
        if on_topic:
            hits, relevant = _on_topic(hits, about)
            if not relevant:
                turn.course = course_before  # a course found by sections on another topic
    if turn.course is None and lesson is not None:
        turn.course = turn.course_by_id(lesson["course_id"])
    if turn.course is None and len(turn.courses) == 1:
        turn.course = turn.courses[0]
    course = turn.course
    if course is None:
        turn.ask_course(turn.courses)
        return
    # The course may have been settled after the schedule: only its lessons count.
    lessons = [item for item in lessons if item["course_id"] == course["id"]]
    lesson, by = _choose(lessons, topic, found.by)
    if found.by not in ("period", "none"):
        lessons = [] if lesson is None else [lesson]  # what the announcement may name
    asked = _Asked(
        topic=topic,
        relevant=relevant,
        pointed=lesson is not None and by in _POINTED,
        missing_day=found.missing_day is not None,
    )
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
            go_on = _lesson_plan(turn, course, schedule, lesson, context, asked)
        elif kind == "slides":
            go_on = _slides(
                turn, course, base, context, lesson, query, format_override, settled, asked
            )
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


# --- the topic, the day and the lesson ---------------------------------------------------------


def _topic_stem(stem: str) -> bool:
    return stem.isalpha() and len(stem) > 1 and stem not in _NOT_TOPIC_STEMS


def requested_topic(turn: Turn) -> Topic:
    """The topic of the request: the planner's search when it names one, else the question.

    The groups are cut out first («ИС-21» is no topic), then command, time and digit words.
    The courses' own words count only when nothing else is left: «по базам данных» names the
    course, «по нормализации баз данных» names the normalization.
    """
    course_stems = frozenset(stem_tokens(" ".join(course["title"] for course in turn.courses)))
    groups = sorted({g for groups in turn.groups.values() for g in groups}, key=len, reverse=True)
    course_only: Topic | None = None
    for text, from_search in ((turn.plan.search, True), (turn.question, False)):
        for group in groups:
            text = re.sub(re.escape(group), " ", text, flags=re.IGNORECASE)
        stems = frozenset(stem for stem in stem_tokens(text) if _topic_stem(stem))
        if stems - course_stems:
            own = stems - course_stems
            return Topic(own, _phrase(text, own, course_stems), True, from_search)
        if stems and course_only is None:
            course_only = Topic(stems, _phrase(text, stems, frozenset()), False, from_search)
    return course_only or Topic(frozenset(), "", False, False)


def _phrase(text: str, stems: frozenset[str], joining: frozenset[str]) -> str:
    """The words of `text` that carry `stems`, with the stop words and `joining` words between
    them and a «Top 10» right after them: «индексы в PostgreSQL», «OWASP Top 10»."""
    words: list[str] = []
    pending: list[str] = []
    after_topic = False
    for token in _TOKEN.findall(text):
        token_stems = set(stem_tokens(token))
        if token_stems & stems:
            words += [*pending, token]
            pending, after_topic = [], True
        elif (
            after_topic
            and token_stems
            and all(stem.isdigit() or stem in _TOPIC_SUFFIX_STEMS for stem in token_stems)
        ):
            words.append(token)
        elif words and (not token_stems or token_stems <= joining):
            pending.append(token)
            after_topic = False
        else:
            pending, after_topic = [], False
    return " ".join(words)


def _capitalized(text: str) -> str:
    return text[:1].upper() + text[1:]


def named_day(text: str, today: date, *, besides: Sequence[date] = ()) -> date | None:
    """The day the text names for a lesson: a date (not one of `besides`, the deadline's),
    «сегодня», «завтра», «послезавтра», or a weekday after «в», «на», «к» (its nearest date from
    today on); None if it names none."""
    dates = stated_dates(text, today) - set(besides)
    if dates:
        return min(dates)
    words = _WORD.findall(text.lower().replace("ё", "е"))
    for cue, days in _RELATIVE_DAYS:
        if any(word == cue or word.startswith(f"{cue}ш") for word in words):
            return today + timedelta(days=days)
    for index, word in enumerate(words):
        stems = stem_tokens(word)
        if not stems or stems[0] not in _WEEKDAY_STEMS:
            continue
        if not _DAY_PREPOSITIONS.isdisjoint(words[max(0, index - 2) : index]):
            return today + timedelta(days=(_WEEKDAY_STEMS[stems[0]] - today.weekday()) % 7)
    return None


def _deadline_day(turn: Turn) -> list[date]:
    try:
        return [datetime.strptime(turn.plan.deadline[:10], "%d.%m.%Y").date()]
    except ValueError:
        return []


def _names_a_time(turn: Turn) -> bool:
    """The question names a time: a period cue of the offline planner at the start of a word
    («следующему»), a lesson noun or a weekday as a whole stem («паре», not «параметры»), or a
    date. The plan's period is no sign: the planner marks every deck request with the next one.
    """
    words = _WORD.findall(turn.question.lower().replace("ё", "е"))
    return (
        any(word.startswith(cue) for word in words for cue, _ in SCHEDULE_CUES)
        or not _LESSON_OR_DAY_STEMS.isdisjoint(stem_tokens(turn.question))
        or bool(stated_dates(turn.question, turn.today))
    )


def _lessons_of(result: ToolResult) -> list[dict[str, Any]]:
    return result.data.get("lessons", []) if result.status == "ok" else []


def _find_lessons(turn: Turn, topic: Topic) -> _Lessons:
    """The lessons a lesson plan or a deck may be for.

    The planner's own today, tomorrow or week are read as before. Otherwise (the planner marks
    every such request with the next lesson): a day the teacher names gives that day's lessons,
    and when it has none the turn says so instead of taking another day; without a day, the
    lessons of the next 14 days that have not started, so a topic can pick its lesson there
    (none in 14 days: the next lesson).
    """
    make, period = turn.plan.make, turn.plan.schedule
    if not {"lesson_plan", "slides"} & set(make) or period not in ("next", "none"):
        if period == "none":
            return _Lessons()
        result = turn.schedule(period, infer_course=True)
        return _Lessons(result, _lessons_of(result), "period")
    day = named_day(turn.question, turn.today, besides=_deadline_day(turn))
    if day is not None:
        result = turn.schedule("day", infer_course=False, day=day)
        missing = day if result.status == "empty" else None
        return _Lessons(result, _lessons_of(result), "day", missing)
    result = turn.schedule("fortnight", infer_course=False)
    if result.status == "empty":
        result = turn.schedule("next", infer_course=False)
    return _Lessons(result, _lessons_of(result), "cue" if _names_a_time(turn) else "next")


def _choose(
    lessons: Sequence[dict[str, Any]], topic: Topic, by: str
) -> tuple[dict[str, Any] | None, str]:
    """The first lesson whose topic the named topic contains or is contained in («агрегация»
    and «Агрегация», «JOIN» and «SQL JOIN»), else the first lesson; and how it was named."""
    if topic.named:
        for lesson in lessons:
            stems = set(stem_tokens(lesson["topic"]))
            if stems and (stems <= topic.stems or topic.stems <= stems):
                return lesson, by if by == "day" else "topic"
    return (lessons[0] if lessons else None), by


def _query(
    turn: Turn, topic: Topic, lesson: dict[str, Any] | None, by: str
) -> tuple[str, frozenset[str]]:
    """The search query and the stems the materials must be about.

    The named topic first; else the lesson's topic when the teacher named the lesson or asked
    for its plan; else the planner's search or the question, as before.
    """
    if topic.named:
        return (turn.plan.search if topic.from_search else topic.phrase), topic.stems
    if lesson is not None and (by in _POINTED or "lesson_plan" in turn.plan.make):
        return lesson["topic"], frozenset(stem_tokens(lesson["topic"]))
    return turn.plan.search or turn.question, topic.stems


def _on_topic(hits: list[SectionHit], stems: frozenset[str]) -> tuple[list[SectionHit], bool]:
    """The hits that share a stem with the topic, and whether together they hold most of its
    stems: «OWASP Top 10» against a scale «из 10 баллов» holds none. Without stems every hit
    counts."""
    if not stems:
        return hits, bool(hits)
    kept: list[SectionHit] = []
    held: set[str] = set()
    for hit in hits:
        shared = stems & set(stem_tokens(f"{hit.document_title} {hit.section_title} {hit.text}"))
        if shared:
            kept.append(hit)
            held |= shared
    relevant = 2 * len(held) > len(stems)
    return (kept if relevant else []), relevant


def _say_day_without_lessons(turn: Turn, day: date) -> None:
    nearest = _lessons_of(turn.schedule("fortnight", infer_course=False))[:NEAREST_LESSONS]
    course_title = None if turn.course is None else turn.course["title"]
    turn.parts.append(
        render.day_without_lessons(day, nearest, course_title=course_title, group=turn.group)
    )
    if "lesson_plan" in turn.plan.make:
        turn.parts.append(render.LESSON_PLAN_DAY_MISSING)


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
    if _names_a_time(turn):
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
    asked: _Asked,
) -> bool:
    """Save the lesson plan; False if the model failed and the other drafts must wait."""
    if asked.missing_day:
        return True  # the turn has said the day has no lesson
    if schedule is not None and schedule.status == "unavailable":
        turn.parts.append(render.SCHEDULE_UNAVAILABLE)
        return True
    if lesson is None:
        turn.parts.append(render.LESSON_NOT_FOUND)
        return True
    if lesson["duration_minutes"] < MIN_LESSON_MINUTES:
        turn.parts.append(render.LESSON_TOO_SHORT)
        return True
    if not asked.relevant:
        return _suggested_lesson_plan(turn, course, lesson, asked.topic)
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


def _suggested_lesson_plan(
    turn: Turn, course: dict[str, str], lesson: dict[str, Any], topic: Topic
) -> bool:
    """The plan of the lesson on a topic the materials do not have: the model writes the
    stages, the plan says they are its suggestion and cites no section."""
    title = lesson["topic"]
    if topic.named and not topic.stems <= set(stem_tokens(lesson["topic"])):
        title = _capitalized(topic.phrase)
    try:
        fields = compose.suggested_lesson_plan_fields(
            turn.llm,
            request=turn.question,
            topic=title,
            lesson=lesson,
            durations=stage_durations(lesson["duration_minutes"]),
            constrained=turn.constrained,
        )
    except LLMError as exc:
        if exc.code != "needs_model":
            turn.unavailable(exc)
            return False
        # The offline stand-in writes no plan of its own; the other kinds go on.
        turn.reply.status = "llm_unavailable"
        append_step(
            turn.reply, TraceStep(tool="save_draft", status="refused", detail_code=exc.code)
        )
        turn.parts.append(render.plan_needs_model(course["title"], title))
        return True
    if turn.date_guard("\n".join(fields.model_dump().values()), [], [lesson]):
        return True
    _save(
        turn,
        course,
        "lesson_plan",
        group=lesson["group"],
        title=f"План занятия: {title}",
        body=lesson_plan_body(
            lesson, fields, topic=title, note=suggested_plan_note(course["title"], title)
        ),
        source_anchors=[],
    )
    if "lesson_plan" in turn.saved_kinds:
        turn.parts.append(render.plan_suggested(course["title"], title))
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
    asked: _Asked,
) -> bool:
    """Build the deck; False if the model failed and the other kinds must wait."""
    if not asked.relevant:
        return _suggested_slides(turn, course, lesson if asked.pointed else None, asked.topic)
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
    elif base:
        topic = base[0].document_title
    else:
        # The topic the teacher named, without the command words of the query.
        topic = _capitalized(asked.topic.phrase) if asked.topic.named else query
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
    if _add_deck(turn, result):
        _add_sources(turn, result.sources)
    return True


def _add_deck(turn: Turn, result: ToolResult) -> bool:
    """Add the built deck to the reply; False (and the problem said) if it was not built."""
    if result.status != "ok" or result.file_id is None:
        turn.parts.append(render.tool_problem(result))
        return False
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
    return True


def slides_asked(text: str) -> int | None:
    """The slide count the text names: «на 10 слайдов», «десять слайдов»; None if none."""
    for match in _SLIDE_COUNT.finditer(text):
        word = match[1].lower()
        count = int(word) if word.isdigit() else _COUNT_WORDS.get(word)
        if count:
            return count
    return None


def _without_scores(deck: SuggestedDeck) -> tuple[SuggestedDeck, bool]:
    """The deck without the lines that state a score, and whether one was dropped: the model
    never states points, as on a deck from the materials."""

    def kept(lines: Sequence[str]) -> list[str]:
        return [line for line in lines if not compose.states_points(line)]

    slides = [slide.model_copy(update={"points": kept(slide.points)}) for slide in deck.slides]
    clean = SuggestedDeck(
        title=deck.title,
        goals=kept(deck.goals),
        slides=[slide for slide in slides if slide.points],
        practice=kept(deck.practice),
    )
    lines = [*deck.goals, *(p for s in deck.slides for p in s.points), *deck.practice]
    left = [*clean.goals, *(p for s in clean.slides for p in s.points), *clean.practice]
    return clean, len(left) < len(lines)


def _suggested_slides(
    turn: Turn, course: dict[str, str], lesson: dict[str, Any] | None, topic: Topic
) -> bool:
    """A deck on a topic the materials do not have: the model writes it in one request, the
    last slide and the reply say it is not from the course. False if the model failed."""
    if topic.named:
        wanted = _capitalized(topic.phrase)
    elif lesson is not None:
        wanted = lesson["topic"]
    else:
        turn.parts.append(render.DECK_TOPIC_NEEDED)
        return True
    asked = slides_asked(turn.question)
    total = None if asked is None else min(max(asked, DECK_MIN_SLIDES), DECK_MAX_SLIDES)
    try:
        written = compose.deck(
            turn.llm,
            request=turn.question,
            topic=wanted,
            course_title=course["title"],
            slides=None if total is None else total - DECK_FRAME_SLIDES,
            constrained=turn.constrained,
        )
    except LLMError as exc:
        if exc.code != "needs_model":
            turn.unavailable(exc)
            return False
        # The offline stand-in writes no deck of its own; the other kinds go on.
        turn.reply.status = "llm_unavailable"
        append_step(
            turn.reply,
            TraceStep(tool="export_presentation", status="refused", detail_code=exc.code),
        )
        said = topic.phrase if topic.named else wanted  # the teacher's words, in their case
        turn.parts.append(render.deck_needs_model(course["title"], said))
        return True
    # The dates are read in the prose only: a code example may hold a date literal.
    prose = [
        written.title,
        *written.goals,
        *(line for slide in written.slides for line in (slide.title, *slide.points)),
        *written.practice,
    ]
    if turn.date_guard("\n".join(prose), [], [lesson] if lesson is not None else []):
        return True
    written, dropped = _without_scores(written)
    if dropped:
        turn.parts.append(render.DECK_POINTS_REJECTED)
    group = _draft_group(turn, course, lesson)
    deck = suggested_deck_plan(written, course_title=course["title"], group=group)
    result = turn.tool(
        "export_presentation",
        course=course["id"],
        group=group,
        template=turn.presentation_template,
        plan=deck.model_dump(),
        source_anchors=[],
    )
    if not _add_deck(turn, result):
        return True
    turn.parts.append(render.deck_suggested(course["title"], deck.title))
    count = result.data["slides"]
    if asked is not None and asked > DECK_MAX_SLIDES:
        turn.parts.append(render.slides_capped(asked, count, DECK_MAX_SLIDES))
    elif asked is not None and asked < DECK_MIN_SLIDES:
        turn.parts.append(render.slides_raised(asked, count))
    elif total is not None and count < total:
        turn.parts.append(render.slides_fewer(total, count))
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
