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
    DECK_TOTAL_MAX,
    DECK_TOTAL_MIN,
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
from app.agent.grounding import named_deadline, stated_dates
from app.agent.offline import LESSON_PLAN_OBJECTS, SCHEDULE_CUES
from app.agent.prompts import WEEKDAYS
from app.agent.reply import ReplyFile, TraceStep, append_step
from app.agent.tools import ToolResult
from app.drafts import DraftKind
from app.llm.client import LLMError
from app.sources.materials import Section, SectionHit, SourceRef
from app.sources.schedule import SourceUnavailable
from app.sources.text import QUERY_SYNONYMS, stem_tokens

if TYPE_CHECKING:
    from app.agent.turn import Turn

# The assignment is saved last and becomes current; slides are a file, not a draft.
_CREATION_ORDER = ("lesson_plan", "slides", "announcement", "assignment")
EXAMPLE_LOOKUP_LIMIT = 20  # the sections the slides' example lookup reads: a demo course whole
NEAREST_LESSONS = 3  # the lessons named when the day the teacher named has none
_WORD = re.compile(r"\w+")
# The pieces of a request: a number with its dots («3.12»), a word as the teacher wrote it with
# its inner hyphen, plus or hash («SQL-инъекции», «C++», «C#»), or one mark.
_PIECE = re.compile(r"\d+(?:\.\d+)+|\w(?:[\w+#-]*[\w+#])?|[^\w\s]")
_LATIN = re.compile(r"[a-z]", re.IGNORECASE)
_CYRILLIC = re.compile(r"[а-яё]", re.IGNORECASE)
# «занятие», «пара», «урок» and the weekdays as stems: «пару» is a lesson, «параметр» is not.
_LESSON_OR_DAY_STEMS = frozenset(stem_tokens(" ".join([*LESSON_PLAN_OBJECTS, *WEEKDAYS])))

# --- the words of a request ---------------------------------------------------------------------

# A topic follows one of these: «по агрегации», «про индексы», «о нормализации», «на тему …».
_TOPIC_PREPOSITIONS = frozenset({"по", "про", "о", "об", "обо"})
# A weekday names the day after a preposition, in its case: «на пятницу», «в среду», «к пятнице»
# («в среде Jupyter» is no day).
_WEEKDAYS_ACCUSATIVE = "понедельник вторник среду четверг пятницу субботу воскресенье".split()
_WEEKDAYS_DATIVE = "понедельнику вторнику среде четвергу пятнице субботе воскресенью".split()
_ACCUSATIVE_PREPOSITIONS = frozenset({"в", "во", "на"})
_DATIVE_PREPOSITIONS = frozenset({"к", "ко"})
# «к пятничной паре», «на понедельничное занятие»: a weekday adjective after a preposition.
_WEEKDAY_ADJECTIVES = ("понедельничн", "вторничн", "средов", "четвергов", "пятничн", "субботн")
_WEEKDAY_ADJECTIVES += ("воскресн",)
# «К среде выполнения»: a program's environment, not a Wednesday; the deadline's reading
# (`grounding.named_deadline`) has the same nouns.
_ENVIRONMENT_NOUNS = frozenset(
    "выполнения разработки исполнения программирования окружения запуска тестирования".split()
)
# «сегодня», «завтра», «послезавтра» and their adjectives («к завтрашнему занятию»).
_RELATIVE_DAYS = (("послезавтра", 2), ("завтра", 1), ("сегодня", 0))
# A word after a preposition that makes the preposition a time, not part of the topic.
_TIME_PREFIXES = (
    "сегодн",
    "завтр",
    "послезавтр",
    "следующ",
    "ближайш",
    "заняти",
    "пар",
    "урок",
    "недел",
    *_WEEKDAY_ADJECTIVES,
)
# What to make: «… по JOIN и объявление» ends the topic at «и».
_MAKE_PREFIXES = ("объявлени", "задани", "домашк", "план", "слайд", "презентац", "презу", "през")
# Words of a request that name no topic: what to make and of what, when, for whom, how, the
# parts of a course. «лекция 4» and «практика 4» name a document: there they are the topic.
_COMMAND_WORDS = """
презентация презентации презентацию презентацией преза презу презы презе презой презка презку
презки презух презуху слайд слайды слайдов слайдам слайдами пример примеры примерами примеров
лекция лекции лекцию лекциям практика практики практику практике практическое практической
практическую задание задания заданию тема темы теме тему курс курса курсу курсе план плана
планы занятие занятия занятию занятий пара пары паре пару урок урока уроку материал материалы
материалам материалов сделай сделайте сделать подготовь подготовьте подготовить создай
создайте создать составь составьте составить напиши напишите написать скинь скиньте пришли
пришлите нужна нужен нужно нужны хочу собери собрать покажи дай нему него ним них неё ней это
этот эта эту этого этой сегодня завтра послезавтра неделя неделю недели ближайшее ближайшему
ближайший ближайшую ближайшей следующее следующему следующий следующую следующей группа
группы группе группу студент студенты студентов критерии баллы балл срок сроки сдача сдачи
формат pptx ppt файл файлы минут минуты час часа введение основы обзор объявление объявления
домашка домашку расписание расписанию пожалуйста январь февраль март апрель май июнь июль
август сентябрь октябрь ноябрь декабрь января февраля марта апреля мая июня июля августа
сентября октября ноября декабря
"""
_COMMAND_STEMS = frozenset(stem_tokens(" ".join([_COMMAND_WORDS, *WEEKDAYS])))
# Day adjectives and how the deck should look are never the topic: «к сегодняшнему занятию»,
# «красивую презентацию».
_COMMAND_PREFIXES = (
    "сегодняшн",
    "завтрашн",
    "послезавтрашн",
    "красив",
    "коротк",
    "кратк",
    "подробн",
    "прост",
    "небольш",
    "хорош",
    "интересн",
    "наглядн",
    *_WEEKDAY_ADJECTIVES,
)
# «лекция 4», «практика 4»: a document's noun is the topic before its number.
_DOCUMENT_STEMS = frozenset(stem_tokens("лекция практика"))
# Words of any course that never decide whether the materials hold a topic: «агрегатные
# функции» is about aggregation.
_GENERAL_STEMS = frozenset(
    stem_tokens("функция тип вид метод способ понятие пример задача принцип работа")
)
_CONJUNCTIONS = frozenset({"и", "или", "а"})  # no inner preposition: «TLS 1.2 и Python 3.10»
_STEM_PREFIX = 6  # two stems with this many first letters in common are one word
# A course's section stem in this share of its sections (and in at least this many) is the
# course's own vocabulary («sql», «таблиц», «запрос»): it alone grounds no topic.
_GENERIC_SHARE = 0.3
_GENERIC_MIN = 3
# The planner's search, the question of a deck and the day: a full date, or a day and a month.
_MONTH_NAMES = (
    "января февраля марта апреля мая июня июля августа сентября октября ноября декабря"
).split()
_FULL_DATE = re.compile(
    r"(?<![\d.])\d{1,2}\.\d{1,2}\.\d{4}(?!\.?\d)|(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)"
    rf"|(?<![\d.])\d{{1,2}}\s+(?:{'|'.join(_MONTH_NAMES)})(?!\w)(?:\s+\d{{4}}(?!\d))?",
    re.IGNORECASE,
)
# «на 04.12», «к 4.12»: a day and a month without a year are a date only after these.
_SHORT_DATE = re.compile(r"(?<!\w)(?:на|к|ко|в|во)\s+(\d{1,2}\.\d{1,2})(?!\.?\d)", re.IGNORECASE)
# The teacher named the lesson: by its day, by a time word, by its topic, or the planner did.
_POINTED = frozenset({"day", "cue", "topic", "period"})
# «на 10 слайдов», «двадцать пять слайдов», «слайдов 8»: the slide count the teacher names.
_SLIDE_COUNT = re.compile(r"(?<![\w.,])(\w+)(?:\s+(\w+))?\s+слайд", re.IGNORECASE)
_SLIDE_COUNT_AFTER = re.compile(r"слайд\w*\s*[:—-]?\s*(\d+)(?![\d.])", re.IGNORECASE)
_UNITS = "один два три четыре пять шесть семь восемь девять".split()
_COUNT_WORDS = {
    word: number
    for number, word in enumerate(
        [
            *_UNITS,
            *"десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать".split(),
            *"шестнадцать семнадцать восемнадцать девятнадцать".split(),
        ],
        start=1,
    )
}
_TENS = {"двадцать": 20, "тридцать": 30, "сорок": 40, "пятьдесят": 50}


@dataclass(frozen=True)
class Topic:
    """What the teacher asked about: the words that name it in the question («по агрегации»),
    else in the planner's search (it maps slang to terms); never a command, day or manner word."""

    stems: frozenset[str] = frozenset()  # the topic words' stems, no digit
    phrase: str = ""  # the topic as written: «агрегации», «OWASP Top 10», «C#»
    said: str = ""  # with its preposition: «по агрегации»; «по теме «X»» without one
    preposition: str = ""  # по, про, о, об, на тему; "" for the search's words
    core: tuple[str, ...] = ()  # the stems before an inner preposition: «индексы в PostgreSQL»
    tokens: frozenset[str] = frozenset()  # words without a stem of two letters: «c#», «c++»
    digits: frozenset[str] = frozenset()
    search: str = ""  # the planner's words for it, in the nominative: «агрегация»
    named: bool = False  # a topic other than the courses themselves: not «по базам данных»

    def heading(self, kind: str) -> str:
        """The topic as a title, in the nominative: the teacher's words after «на тему» or with
        no Russian word to inflect («OWASP Top 10», «JOIN в PostgreSQL»), else the planner's
        words that hold the topic («Репликация»), else `kind` with the teacher's phrase
        («Презентация про репликацию»), never an oblique form cut out of it («Репликацию»)."""
        if self.preposition == "на тему" or not _inflected(self.phrase):
            return _capitalized(self.phrase)
        if self.search:
            return _capitalized(self.search)
        return f"{kind} {self.said}" if self.preposition else _capitalized(self.phrase)


def _inflected(phrase: str) -> bool:
    """The phrase has a Russian word with a stem, which a preposition puts in its case."""
    return any(_CYRILLIC.search(word) and stem_tokens(word) for word in phrase.split())


def _lesson_topic(lesson: dict[str, Any]) -> Topic:
    """The lesson's own topic, for a request that names none."""
    stems = tuple(stem for stem in stem_tokens(lesson["topic"]) if _topic_stem(stem))
    return Topic(
        stems=frozenset(stems),
        phrase=lesson["topic"],
        said=f"по теме «{lesson['topic']}»",
        core=stems,
        search=lesson["topic"],
        named=True,
    )


@dataclass
class _Lessons:
    """The lessons the turn found for a lesson plan or a deck, and how the lesson was named."""

    schedule: ToolResult | None = None
    lessons: list[dict[str, Any]] = field(default_factory=list)
    by: str = "none"  # day, cue (a time word), period (the planner's week), next
    missing_day: date | None = None  # the named day, when it has no lesson


@dataclass(frozen=True)
class _Asked:
    topic: Topic
    relevant: bool  # the materials found are about the topic
    pointed: bool  # the teacher named the lesson
    missing_day: bool
    attributed: bool  # the teacher named or implied the course (by a group or a lesson)
    differs: bool  # the teacher named another topic than the chosen lesson's


class _AskCourse(Exception):
    """The topic is in the materials of several courses: the teacher chooses."""

    def __init__(self, courses: list[dict[str, str]]) -> None:
        self.courses = courses


def create(turn: Turn) -> None:
    make = set(turn.plan.make)
    if "assignment" not in make:  # an assignment settles its course as before
        _group_of_question(turn)
    topic = requested_topic(turn)
    found = _find_lessons(turn, topic)
    lesson, by = _choose(found.lessons, topic, found.by)
    if found.missing_day is not None:
        _say_day_without_lessons(turn, found.missing_day)
        rest = make - {"lesson_plan"} - (set() if topic.named else {"slides"})
        if not rest:
            return
    pointed = lesson is not None and by in _POINTED
    if make == {"slides"} and not topic.named and not pointed:
        turn.parts.append(render.DECK_TOPIC_NEEDED)
        return
    # The lesson the teacher named settles the course before the search; so does the next
    # lesson of a lesson plan, as it always did. The next lesson of a deck does not, nor does
    # the first lesson of the planner's week.
    named_lesson = pointed and by != "period"
    attributed = turn.course is not None or named_lesson
    if turn.course is None and lesson is not None:
        if named_lesson or (by == "next" and "lesson_plan" in make):
            turn.course, attributed = turn.course_by_id(lesson["course_id"]), True
    on_topic = "assignment" not in make
    try:
        if turn.course is None and topic.named and on_topic:
            turn.course = _course_of_material(turn, topic, found.lessons)
    except _AskCourse as asked_course:
        turn.ask_course(asked_course.courses)
        return
    except SourceUnavailable:
        turn.parts.append(render.MATERIALS_UNAVAILABLE)
        return
    query = _query(turn, topic, lesson, by)
    hits: list[SectionHit] = []
    relevant = True
    if {"lesson_plan", "slides", "assignment"} & make:
        course_before = turn.course
        # An assignment quotes the materials: nothing found ends the turn as before. A topic
        # no course holds asks no course: the model writes the deck.
        found_hits, _ = turn.search(
            query,
            allow_empty=on_topic,
            ask_course=not (on_topic and topic.named and course_before is None),
        )
        if found_hits is None:
            return
        hits = found_hits
        if on_topic:
            subject = topic if topic.named else None
            if subject is None and lesson is not None and query == lesson["topic"]:
                subject = _lesson_topic(lesson)
            try:
                hits, relevant = _on_topic(turn, hits, subject, course_before)
            except SourceUnavailable:
                turn.parts.append(render.MATERIALS_UNAVAILABLE)
                return
            if not relevant:
                turn.course = course_before  # a course found by sections on another topic
    if turn.course is None and lesson is not None and (named_lesson or make - {"slides"}):
        turn.course, attributed = turn.course_by_id(lesson["course_id"]), True
    if turn.course is None and len(turn.courses) == 1:
        turn.course, attributed = turn.courses[0], True
    course = turn.course
    if course is None and make == {"slides"} and topic.named and not relevant:
        # Nobody named the course: the deck names none; it is stored with the next lesson's.
        course = turn.course_by_id(found.lessons[0]["course_id"]) if found.lessons else None
        course = course or (turn.courses[0] if turn.courses else None)
        attributed = False
    if course is None:
        turn.ask_course(turn.courses)
        return
    # The course may have been settled after the schedule: only its lessons count.
    lessons = [item for item in found.lessons if item["course_id"] == course["id"]]
    # A deck nobody attributed is no lesson's.
    lesson, by = _choose(lessons, topic, found.by)
    if not attributed and make == {"slides"}:
        lesson, by = None, "none"
    if found.by not in ("period", "none"):
        lessons = [] if lesson is None else [lesson]  # what the announcement may name
    asked = _Asked(
        topic=topic,
        relevant=relevant,
        pointed=lesson is not None and by in _POINTED,
        missing_day=found.missing_day is not None,
        attributed=attributed,
        differs=lesson is not None and topic.named and not _matches(topic, lesson["topic"]),
    )
    try:
        base = base_document(hits, turn.deps.materials.document_sections)
    except SourceUnavailable:
        turn.parts.append(render.MATERIALS_UNAVAILABLE)
        return
    base_format = find_requirements(hits, base).format
    settled = formats.Settled()
    if {"lesson_plan", "slides", "assignment"} & make:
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
            go_on = _lesson_plan(turn, course, found.schedule, lesson, context, asked)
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
    drafts_asked = make - {"slides"}
    if turn.plan.publish and drafts_asked and drafts_asked <= turn.saved_kinds:
        turn.publish()
    elif turn.plan.publish and not drafts_asked and turn.reply.files:
        turn.parts.append(render.NOT_PUBLISHABLE)
    if turn.draft_sources:
        turn.reply.sources = turn.draft_sources
        turn.parts.append(render.sources_block(list(enumerate(turn.draft_sources, start=1))))


# --- the topic ----------------------------------------------------------------------------------


def _capitalized(text: str) -> str:
    return text[:1].upper() + text[1:]


def _topic_stem(stem: str) -> bool:
    return stem.isalpha() and len(stem) > 1


def _command(word: str, following: str = "") -> bool:
    """A word that names no topic; «лекция» and «практика» before a number name a document."""
    lowered = word.lower().replace("ё", "е")
    stems = stem_tokens(lowered)
    if stems and stems[0] in _DOCUMENT_STEMS and following[:1].isdigit():
        return False
    if any(lowered.startswith(prefix) for prefix in _COMMAND_PREFIXES):
        return True
    return bool(stems) and all(stem in _COMMAND_STEMS for stem in stems)


def _time_after(word: str, following: str) -> bool:
    """A preposition with a time after it: «на среду», «к пятнице», «к следующему», «на 10»."""
    word, following = word.lower(), following.lower().replace("ё", "е")
    if following[:1].isdigit():
        return word in _ACCUSATIVE_PREPOSITIONS | _DATIVE_PREPOSITIONS | {"до", "с", "со", "за"}
    if word in _ACCUSATIVE_PREPOSITIONS and following in _WEEKDAYS_ACCUSATIVE:
        return True
    if word in _DATIVE_PREPOSITIONS and following in _WEEKDAYS_DATIVE:
        return True
    prepositions = _ACCUSATIVE_PREPOSITIONS | _DATIVE_PREPOSITIONS | {"до", "с", "со", "за"}
    return word in prepositions and following.startswith(_TIME_PREFIXES)


def _groups(turn: Turn) -> list[str]:
    return sorted({g for groups in turn.groups.values() for g in groups}, key=len, reverse=True)


def _question_phrase(turn: Turn, text: str) -> tuple[str, str, list[str]] | None:
    """(preposition, said, words) of the first topic phrase of the question: the words after
    «по», «про», «о», «об» or «на тему», up to a mark, «для», a time («на среду», «к пятнице»),
    «и» before another thing to make, a group or a command word after the topic words."""
    pieces = [(m.start(), m.end(), m[0]) for m in _PIECE.finditer(text)]
    groups = {group.casefold() for group in _groups(turn)}
    lowered = [piece.lower() for _, _, piece in pieces]
    for index, word in enumerate(lowered):
        if word in _TOPIC_PREPOSITIONS:
            preposition, first = word, index + 1
        elif word == "на" and lowered[index + 1 : index + 2] == ["тему"]:
            preposition, first = "на тему", index + 2
        else:
            continue
        words: list[tuple[int, int, str]] = []
        position = first
        while position < len(pieces):
            start, end, piece = pieces[position]
            following = pieces[position + 1][2] if position + 1 < len(pieces) else ""
            low = piece.lower()
            if piece in '«»"':
                position += 1
                continue
            if not (piece[:1].isalnum() or piece[:1] == "_") or low == "для":
                break
            if low.casefold() in groups:
                break
            if _time_after(low, following):
                break
            if low in ("и", "а") and following.lower().startswith(_MAKE_PREFIXES):
                break
            if _command(piece, following):
                if words:
                    break
                position += 1
                continue
            words.append((start, end, piece))
            position += 1
        # Stop words and prepositions do not end a topic: «индексы в» is «индексы».
        while words and not any(_topic_stem(s) for s in stem_tokens(words[-1][2])):
            if _LATIN.search(words[-1][2]) or words[-1][2][:1].isdigit():
                break
            words.pop()
        if words:
            said_end = words[-1][1]
            if text[said_end : said_end + 1] == "»" and "«" in text[pieces[index][0] : said_end]:
                said_end += 1
            said = " ".join(text[pieces[index][0] : said_end].split())
            return preposition, said, [piece for _, _, piece in words]
    return None


def _search_words(turn: Turn) -> list[str]:
    """The planner's search without groups, command and stop words."""
    groups = {group.casefold() for group in _groups(turn)}
    pieces = [m[0] for m in _PIECE.finditer(turn.plan.search)]
    words = []
    for index, piece in enumerate(pieces):
        following = pieces[index + 1] if index + 1 < len(pieces) else ""
        if not piece[:1].isalnum() or piece.casefold() in groups or _command(piece, following):
            continue
        if not stem_tokens(piece) and not piece[:1].isdigit():
            continue  # a stop word
        words.append(piece)
    return words


def _topic_of(words: Sequence[str], course_stems: frozenset[str]) -> Topic:
    """The stems, core, stemless tokens and digits of the topic words."""
    stems: list[str] = []
    core: list[str] = []
    tokens: set[str] = set()
    digits: set[str] = set()
    inner = False  # past an inner preposition: «индексы в PostgreSQL»
    for word in words:
        word_stems = stem_tokens(word)
        alpha = [stem for stem in word_stems if _topic_stem(stem)]
        digits |= {stem for stem in word_stems if stem.isdigit()}
        if not word_stems and stems and word.lower() not in _CONJUNCTIONS:
            inner = True
        if word_stems and not alpha and not any(stem.isdigit() for stem in word_stems):
            tokens.add(word.lower())
        stems += alpha
        if not inner:
            core += alpha
    own = set(stems) - course_stems
    return Topic(
        stems=frozenset(stems),
        phrase=" ".join(words),
        core=tuple(dict.fromkeys(core or stems)),
        tokens=frozenset(tokens),
        digits=frozenset(digits),
        named=bool(own or tokens),
    )


def requested_topic(turn: Turn) -> Topic:
    """The topic only from what names it: the phrase after «по», «про», «о», «об» or «на тему»
    in the question, kept when the planner's search holds its stems (the search may map slang to
    terms); else the planner's search without command words; else the phrase. A day adjective,
    a manner word or another thing to make is never the topic; no such phrase, no topic."""
    course_stems = frozenset(stem_tokens(" ".join(course["title"] for course in turn.courses)))
    found = _question_phrase(turn, turn.question)
    search = _search_words(turn)
    searched = _topic_of(search, course_stems) if search else None
    asked = _topic_of(found[2], course_stems) if found else None
    if asked is not None and found is not None:
        preposition, said, _ = found
        held = searched is not None and _held(asked, searched)
        if held or searched is None or not searched.named:
            return Topic(
                stems=asked.stems,
                phrase=asked.phrase,
                said=said,
                preposition=preposition,
                core=asked.core,
                tokens=asked.tokens,
                digits=asked.digits,
                search=" ".join(search) if held else "",
                named=asked.named,
            )
    if searched is not None:
        return Topic(
            stems=searched.stems,
            phrase=searched.phrase,
            said=f"по теме «{_capitalized(searched.phrase)}»",
            core=searched.core,
            tokens=searched.tokens,
            digits=searched.digits,
            search=searched.phrase,
            named=searched.named,
        )
    return Topic()


def _held(asked: Topic, searched: Topic) -> bool:
    """The search holds every word of the question's topic: «джоины» in «джоины слайды»."""
    if not (asked.stems or asked.tokens) or not asked.tokens <= searched.tokens:
        return False
    return not asked.stems or _subset(asked.stems, searched.stems)


def _same(first: str, second: str) -> bool:
    """One word: the same stem, a slang term and its term, or six first letters in common
    («агрегатн» and «агрегац»)."""
    if first == second or second in QUERY_SYNONYMS.get(first, ()):
        return True
    if first in QUERY_SYNONYMS.get(second, ()):
        return True
    common = 0
    for a, b in zip(first, second, strict=False):
        if a != b:
            break
        common += 1
    return common >= _STEM_PREFIX


def _subset(stems: Sequence[str] | frozenset[str], others: Sequence[str] | frozenset[str]) -> bool:
    return bool(stems) and all(any(_same(stem, other) for other in others) for stem in stems)


def _matches(topic: Topic, lesson_topic: str) -> bool:
    """The lesson is on the topic: its topic's stems hold the topic's or the other way round
    («JOIN» and «SQL JOIN», «агрегатные функции» and «Агрегация»)."""
    stems = [stem for stem in stem_tokens(lesson_topic) if _topic_stem(stem)]
    core = topic.core or tuple(topic.stems)
    return _subset(stems, core) or _subset(core, stems)


# --- the day and the lesson ---------------------------------------------------------------------


def named_day(text: str, today: date, *, besides: Sequence[date] = ()) -> date | None:
    """The day the text names for a lesson: a full date or a day and month name anywhere, a day
    and month after «на», «к» or «в» («Python 3.12» is no date; nor is a date of `besides`, the
    deadline's), «сегодня», «завтра», «послезавтра» and their adjectives, or a weekday after
    a preposition in its case (its nearest date from today on, or in the next week after
    «следующую» or before «следующей недели»; not «к среде выполнения», nor a day of
    `besides`); None if it names none."""
    found = [m[0] for m in _FULL_DATE.finditer(text)]
    found += [m[1] for m in _SHORT_DATE.finditer(text)]
    dates = {day for piece in found for day in stated_dates(piece, today)} - set(besides)
    if dates:
        return min(dates)
    words = _WORD.findall(text.lower().replace("ё", "е"))
    for cue, days in _RELATIVE_DAYS:
        if any(word == cue or word.startswith(f"{cue}ш") for word in words):
            return today + timedelta(days=days)
    for index, word in enumerate(words):
        before = words[max(0, index - 2) : index]
        weekday = _weekday(word, before)
        after = words[index + 1 : index + 3]
        if weekday is None or (word.startswith("сред") and _ENVIRONMENT_NOUNS & set(after[:1])):
            continue
        if any(w.startswith("следующ") for w in before) or (
            after[:1] and after[0].startswith("следующ") and after[1:2] == ["недели"]
        ):
            monday = today + timedelta(days=7 - today.weekday())
            day = monday + timedelta(days=weekday)
        else:
            day = today + timedelta(days=(weekday - today.weekday()) % 7)
        if day not in besides:
            return day
    return None


def _weekday(word: str, before: Sequence[str]) -> int | None:
    """The weekday a word names after a preposition in its case: «на среду», «к пятнице», «к
    пятничной паре»."""
    if word in _WEEKDAYS_ACCUSATIVE and not _ACCUSATIVE_PREPOSITIONS.isdisjoint(before):
        return _WEEKDAYS_ACCUSATIVE.index(word)
    if word in _WEEKDAYS_DATIVE and not _DATIVE_PREPOSITIONS.isdisjoint(before):
        return _WEEKDAYS_DATIVE.index(word)
    prepositions = _ACCUSATIVE_PREPOSITIONS | _DATIVE_PREPOSITIONS
    for index, prefix in enumerate(_WEEKDAY_ADJECTIVES):
        if word.startswith(prefix) and not prepositions.isdisjoint(before):
            return index
    return None


def _deadline_day(turn: Turn) -> list[date]:
    """The days of the deadline, which name no lesson: the planner's, and the assignment's in
    the teacher's words («срок к пятнице») whether or not the planner set it."""
    days = []
    try:
        days.append(datetime.strptime(turn.plan.deadline[:10], "%d.%m.%Y").date())
    except ValueError:
        pass
    if "assignment" in turn.plan.make:
        named = named_deadline(turn.question, turn.today)
        if named is not None:
            days.append(named.at.date())
    return days


_ANNOUNCEMENT_TEXT = re.compile(r":|(?<!\w)что(?!\w)|(?<!\w)объявлени", re.IGNORECASE)


def _day_text(turn: Turn) -> str:
    """The question without the announcement's own text: «объявление, что в пятницу пары не
    будет» names no day of the deck or the plan."""
    if "announcement" not in turn.plan.make:
        return turn.question
    found = _ANNOUNCEMENT_TEXT.search(turn.question)
    return turn.question if found is None else turn.question[: found.start()]


def _names_a_time(turn: Turn) -> bool:
    """The question names a time: a period cue of the offline planner at the start of a word
    («следующему»), a lesson noun or a weekday as a whole stem («паре», not «параметры»), or a
    date. The plan's period is no sign: the planner marks every deck request with the next one.
    """
    text = _day_text(turn)
    words = _WORD.findall(text.lower().replace("ё", "е"))
    return (
        any(word.startswith(cue) for word in words for cue, _ in SCHEDULE_CUES)
        or not _LESSON_OR_DAY_STEMS.isdisjoint(stem_tokens(text))
        or named_day(text, turn.today) is not None
    )


def _lessons_of(result: ToolResult) -> list[dict[str, Any]]:
    return result.data.get("lessons", []) if result.status == "ok" else []


def _group_of_question(turn: Turn) -> None:
    """A group the question names settles the scope as the planner's group does: «для ПИ-22»."""
    if turn.group is not None:
        return
    words = {m[0].casefold() for m in _PIECE.finditer(turn.question)}
    named = [group for group in _groups(turn) if group.casefold() in words]
    if len(named) != 1:
        return
    owners = [c for c in turn.courses if named[0] in turn.groups[c["id"]]]
    if turn.course is not None and turn.course not in owners:
        return
    turn.group = named[0]
    if turn.course is None and len(owners) == 1:
        turn.course = owners[0]


def _find_lessons(turn: Turn, topic: Topic) -> _Lessons:
    """The lessons a lesson plan or a deck may be for.

    A day the teacher names, or the planner's today or tomorrow, gives that day's lessons, and
    when it has none the turn says so instead of taking another day; the planner's week is read
    as before; otherwise (the planner marks every such request with the next lesson) the
    lessons of the next 14 days that have not started, so a topic can pick its lesson there
    (none in 14 days: the next lesson).
    """
    make, period = turn.plan.make, turn.plan.schedule
    if not {"lesson_plan", "slides"} & set(make):
        if period == "none":
            return _Lessons()
        result = turn.schedule(period, infer_course=True)
        return _Lessons(result, _lessons_of(result), "period")
    day = named_day(_day_text(turn), turn.today, besides=_deadline_day(turn))
    if day is None and period in ("today", "tomorrow"):
        day = turn.today + timedelta(days=0 if period == "today" else 1)
    if day is not None:
        result = turn.schedule("day", infer_course=False, day=day)
        missing = day if result.status == "empty" else None
        return _Lessons(result, _lessons_of(result), "day", missing)
    if period == "week":
        result = turn.schedule(period, infer_course=True)
        return _Lessons(result, _lessons_of(result), "period")
    result = turn.schedule("fortnight", infer_course=False)
    if result.status == "empty":
        result = turn.schedule("next", infer_course=False)
    return _Lessons(result, _lessons_of(result), "cue" if _names_a_time(turn) else "next")


def _choose(
    lessons: Sequence[dict[str, Any]], topic: Topic, by: str
) -> tuple[dict[str, Any] | None, str]:
    """The first lesson on the named topic («агрегация» and «Агрегация», «JOIN» and «SQL
    JOIN»), else the first lesson; and how it was named."""
    if topic.named:
        for lesson in lessons:
            if _matches(topic, lesson["topic"]):
                return lesson, by if by == "day" else "topic"
    return (lessons[0] if lessons else None), by


def _query(turn: Turn, topic: Topic, lesson: dict[str, Any] | None, by: str) -> str:
    """The search query: the named topic first; else the lesson's topic when the teacher named
    the lesson or asked for its plan; else the planner's search or the question, as before. An
    assignment searches as before."""
    if "assignment" in turn.plan.make:
        return turn.plan.search or turn.question
    if topic.named:
        return turn.plan.search if topic.search and not topic.preposition else topic.phrase
    if lesson is not None and (by in _POINTED or "lesson_plan" in turn.plan.make):
        return lesson["topic"]
    return turn.plan.search or turn.question


# --- whether the materials hold the topic -------------------------------------------------------


@dataclass(frozen=True)
class _Vocabulary:
    """The stems of each section of a course: how often a stem occurs there."""

    sections: list[frozenset[str]]
    texts: list[str]

    def df(self, stem: str) -> int:
        return sum(any(_same(stem, other) for other in section) for section in self.sections)

    def generic(self, stem: str, course_stems: frozenset[str]) -> bool:
        if stem in _GENERAL_STEMS or any(_same(stem, other) for other in course_stems):
            return True
        return self.df(stem) >= max(_GENERIC_MIN, _GENERIC_SHARE * len(self.sections))


def _section_stems(section: Section | SectionHit) -> frozenset[str]:
    return frozenset(
        stem_tokens(f"{section.document_title} {section.section_title} {section.text}")
    )


def _vocabulary(turn: Turn, course_id: str) -> _Vocabulary:
    """The course's sections as the search sees them; `SourceUnavailable` if the materials are
    down."""
    materials = turn.deps.materials
    sections = [
        section
        for document in materials.list_documents([course_id])
        for section in materials.document_sections(course_id, document.slug)
    ]
    return _Vocabulary(
        [_section_stems(section) for section in sections],
        [f"{s.document_title} {s.section_title} {s.text}".lower() for s in sections],
    )


def _has_token(text: str, token: str) -> bool:
    return re.search(rf"(?<![\w+#]){re.escape(token)}(?![\w+#])", text) is not None


def _required(topic: Topic, vocabulary: _Vocabulary, course_stems: frozenset[str]) -> list[str]:
    """The stems the course must hold for the topic: its stems that are not the course's own
    vocabulary («оптимизация SQL-запросов» needs «оптимизац»), or all of them when every one is
    («JOIN» in «Базы данных»)."""
    core = list(topic.core)
    rare = [stem for stem in core if not vocabulary.generic(stem, course_stems)]
    return rare or core


def _holds(turn: Turn, topic: Topic, vocabulary: _Vocabulary) -> bool:
    course_stems = frozenset(stem_tokens(" ".join(c["title"] for c in turn.courses)))
    required = _required(topic, vocabulary, course_stems)
    if any(not any(_has_token(text, token) for text in vocabulary.texts) for token in topic.tokens):
        return False
    if not required:
        return bool(topic.tokens)
    return all(vocabulary.df(stem) > 0 for stem in required)


def _course_of_material(
    turn: Turn, topic: Topic, lessons: Sequence[dict[str, Any]]
) -> dict[str, str] | None:
    """The course whose materials hold the topic, for a request that names no course: the one
    course with a document titled by it («Практика 4», «Лекция 4»), else the one course whose
    sections hold it; of several, the next lesson's (else `_AskCourse`); of none, None."""
    titled = [
        course
        for course in turn.courses
        if any(
            _titled(topic, document.title)
            for document in turn.deps.materials.list_documents([course["id"]])
        )
    ]
    if len(titled) == 1:
        return titled[0]
    holding = [c for c in turn.courses if _holds(turn, topic, _vocabulary(turn, c["id"]))]
    if len(holding) <= 1:
        return holding[0] if holding else None
    nearest = next((c for c in holding if lessons and c["id"] == lessons[0]["course_id"]), None)
    if nearest is None:
        raise _AskCourse(holding)
    return nearest


def _titled(topic: Topic, title: str) -> bool:
    """The document's title names the topic: all its core stems and numbers («Практика 4»)."""
    stems = stem_tokens(title)
    if not topic.core or not _subset(topic.core, stems):
        return False
    return topic.digits <= set(stems)


def _on_topic(
    turn: Turn,
    hits: list[SectionHit],
    topic: Topic | None,
    course: dict[str, str] | None,
) -> tuple[list[SectionHit], bool]:
    """The hits on the topic, and whether the course holds it.

    A stem frequent across the course's sections («sql», «таблиц», «запрос») holds no topic on
    its own: the topic's other stems must be in the course and the hits kept are those with its
    rarest one. A topic without a stem («C#», «C++») is matched by the word itself. No course,
    no topic held; no topic, every hit counts.
    """
    if topic is None:
        return hits, bool(hits)
    if course is None:
        return [], False
    vocabulary = _vocabulary(turn, course["id"])
    if not _holds(turn, topic, vocabulary):
        return [], False
    course_stems = frozenset(stem_tokens(" ".join(c["title"] for c in turn.courses)))
    required = _required(topic, vocabulary, course_stems)
    rarest = min(required, key=vocabulary.df) if required else None
    kept = [
        hit
        for hit in hits
        if (rarest is None or any(_same(rarest, stem) for stem in _section_stems(hit)))
        and all(_has_token(f"{hit.section_title} {hit.text}".lower(), t) for t in topic.tokens)
    ]
    return kept, bool(kept)


def _say_day_without_lessons(turn: Turn, day: date) -> None:
    nearest = _lessons_of(turn.schedule("fortnight", infer_course=False))[:NEAREST_LESSONS]
    course_title = None if turn.course is None else turn.course["title"]
    turn.parts.append(
        render.day_without_lessons(day, nearest, course_title=course_title, group=turn.group)
    )
    if "lesson_plan" in turn.plan.make:
        turn.parts.append(render.LESSON_PLAN_DAY_MISSING)


def _draft_group(turn: Turn, course: dict[str, str], lesson: dict[str, Any] | None) -> str | None:
    if lesson is not None:
        return lesson["group"]
    if turn.group is not None:
        return turn.group
    groups = turn.groups[course["id"]]
    return groups[0] if len(groups) == 1 else None


def _model_failed(turn: Turn, exc: LLMError, tool: str, needs_model: str) -> bool:
    """A model text failed: the offline stand-in's `needs_model` refuses the step, says
    `needs_model` and lets the other kinds go on (True); any other failure says the model is
    unavailable and stops them (False)."""
    if exc.code != "needs_model":
        turn.unavailable(exc)
        return False
    turn.reply.status = "llm_unavailable"
    append_step(turn.reply, TraceStep(tool=tool, status="refused", detail_code=exc.code))
    turn.parts.append(needs_model)
    return True


def _lesson_plan(
    turn: Turn,
    course: dict[str, str],
    schedule: ToolResult | None,
    lesson: dict[str, Any] | None,
    context: list[Section],
    asked: _Asked,
) -> bool:
    """Save the lesson plan; False if the model failed and the other drafts must wait.

    The plan of a lesson on another topic than the one the teacher named is on the teacher's
    topic: its title says so, its body names both, and so does the reply."""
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
        return _suggested_lesson_plan(turn, course, lesson, asked)
    topic = asked.topic
    model_lesson = {**lesson, "topic": topic.heading("Занятие")} if asked.differs else lesson
    try:
        fields = compose.lesson_plan_fields(
            turn.llm,
            lesson=model_lesson,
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
            title=_plan_title(lesson, asked),
            body=lesson_plan_body(lesson, fields, asked=topic.said if asked.differs else None),
            source_anchors=[s.anchor for s in context],
        )
        _say_differs(turn, "lesson_plan", lesson, asked)
    return True


def _plan_title(lesson: dict[str, Any], asked: _Asked) -> str:
    """«План занятия: SQL JOIN»; on another topic, the teacher's words: «План занятия по
    агрегации»."""
    if asked.differs:
        return f"План занятия {asked.topic.said}"
    return f"План занятия: {lesson['topic']}"


def _about(asked: _Asked, lesson: dict[str, Any] | None) -> str:
    """The topic as the teacher named it, or the lesson's: «по нормализации», «по теме «X»»."""
    if asked.topic.named:
        return asked.topic.said
    return f"по теме «{lesson['topic']}»" if lesson is not None else ""


def _say_differs(turn: Turn, kind: str, lesson: dict[str, Any] | None, asked: _Asked) -> None:
    """The line that says the chosen lesson has another topic than the one asked for."""
    built = kind in turn.saved_kinds if kind != "slides" else bool(turn.reply.files)
    if lesson is not None and asked.differs and built:
        name = "план занятия" if kind == "lesson_plan" else "презентация"
        turn.parts.append(render.schedule_differs(lesson, name, asked.topic.said))


def _suggested_lesson_plan(
    turn: Turn, course: dict[str, str], lesson: dict[str, Any], asked: _Asked
) -> bool:
    """The plan of the lesson on a topic the materials do not have: the model writes the
    stages, the plan says they are its suggestion and cites no section."""
    searched, about = render.where(course["title"]), _about(asked, lesson)
    heading = asked.topic.heading("Занятие") if asked.differs else lesson["topic"]
    try:
        fields = compose.suggested_lesson_plan_fields(
            turn.llm,
            request=turn.question,
            topic=heading,
            lesson=lesson,
            durations=stage_durations(lesson["duration_minutes"]),
            constrained=turn.constrained,
        )
    except LLMError as exc:
        return _model_failed(turn, exc, "save_draft", render.plan_needs_model(searched, about))
    if turn.date_guard("\n".join(fields.model_dump().values()), [], [lesson]):
        return True
    _save(
        turn,
        course,
        "lesson_plan",
        group=lesson["group"],
        title=_plan_title(lesson, asked),
        body=lesson_plan_body(
            lesson,
            fields,
            asked=asked.topic.said if asked.differs else None,
            note=suggested_plan_note(searched, about),
        ),
        source_anchors=[],
    )
    if "lesson_plan" in turn.saved_kinds:
        turn.parts.append(render.plan_suggested(searched, about))
    _say_differs(turn, "lesson_plan", lesson, asked)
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
    """Build the deck; False if the model failed and the other kinds must wait.

    The deck of the lesson the teacher named on its own topic is titled by the lesson; any
    other deck from the materials by its material (the task document, else the first section).
    """
    if asked.missing_day and not asked.topic.named:
        return True  # the turn has said the day has no lesson
    if not asked.pointed:
        lesson = None  # a deck on another topic than the next lesson: its own material names it
    if not asked.relevant:
        return _suggested_slides(turn, course, lesson, asked)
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
    if lesson is not None and not asked.differs:
        topic = lesson["topic"]
    elif base:
        topic = base[0].document_title
    elif context:
        topic = context[0].section_title
    else:
        topic = asked.topic.heading("Презентация") if asked.topic.named else query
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
        _say_differs(turn, "slides", lesson, asked)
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


def _count(word: str, unit: str | None = None) -> int | None:
    """«10», «десять», «двадцать пять»."""
    word = word.lower()
    if word.isdigit():
        return int(word)
    if word in _TENS:
        units = _COUNT_WORDS.get((unit or "").lower(), 0) if unit else 0
        return _TENS[word] + (units if units < 10 else 0)
    return _COUNT_WORDS.get(word)


def slides_asked(text: str) -> int | None:
    """The slide count the text names: «на 10 слайдов», «двадцать пять слайдов», «слайдов 8»;
    None if none."""
    for match in _SLIDE_COUNT.finditer(text):
        first, second = match[1], match[2]
        if second is not None:
            count = _count(first, second) if first.lower() in _TENS else _count(second)
        else:
            count = _count(first)
        if count:
            return count
    found = _SLIDE_COUNT_AFTER.search(text)
    return int(found[1]) if found and int(found[1]) else None


def _without_scores(deck: SuggestedDeck) -> tuple[SuggestedDeck, bool]:
    """The deck without the lines that name points, and whether one was dropped: the model
    never states points, as on a deck from the materials. «3 из 5 вопросов» and «TLS 1.2/1.3»
    are no score."""

    def kept(lines: Sequence[str]) -> list[str]:
        return [line for line in lines if not compose.mentions_points(line)]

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


def _invented_dates(turn: Turn, prose: str, lessons: Sequence[dict[str, Any]]) -> bool:
    """True (and the deck's notice said) if the model's deck states a full date or a day and
    month name that no message of the teacher and no lesson states. A version («Python 3.12»,
    «TLS 1.2») is no date."""
    stated = {day for m in _FULL_DATE.finditer(prose) for day in stated_dates(m[0], turn.today)}
    dates = turn.ungrounded(prose, [], lessons) & stated
    if dates:
        listed = ", ".join(day.strftime("%d.%m.%Y") for day in sorted(dates))
        turn.parts.append(render.DATE_GUARD_DECK.format(dates=listed))
    return bool(dates)


def _suggested_slides(
    turn: Turn, course: dict[str, str], lesson: dict[str, Any] | None, asked: _Asked
) -> bool:
    """A deck on a topic the materials do not have: the model writes it in one request, the
    first and last slides and the reply say it is not from the course. The course and group are
    named only when the teacher named or implied them. False if the model failed."""
    topic = asked.topic
    if topic.named:
        title = topic.heading("Презентация")
    elif lesson is not None:
        title = lesson["topic"]
    else:
        turn.parts.append(render.DECK_TOPIC_NEEDED)
        return True
    course_title = course["title"] if asked.attributed else None
    # The model gets the topic in the teacher's words: «про репликацию», «по теме «X»».
    searched, about = render.where(course_title), _about(asked, lesson)
    count = slides_asked(turn.question)
    total = None if count is None else min(max(count, DECK_TOTAL_MIN), DECK_TOTAL_MAX)
    try:
        written = compose.deck(
            turn.llm,
            request=turn.question,
            topic=about,
            title=title,
            course_title=course_title,
            slides=None if total is None else total - DECK_FRAME_SLIDES,
        )
    except LLMError as exc:
        if exc.code == "bad_response":
            turn.reply.status = "llm_unavailable"
            turn.parts.append(render.DECK_BAD_FORMAT)
            return False
        return _model_failed(
            turn, exc, "export_presentation", render.deck_needs_model(searched, about)
        )
    # The dates are read in the prose only: a code example may hold a date literal.
    prose = [
        written.title,
        *written.goals,
        *(line for slide in written.slides for line in (slide.title, *slide.points)),
        *written.practice,
    ]
    if _invented_dates(turn, "\n".join(prose), [lesson] if lesson is not None else []):
        return True
    written, dropped = _without_scores(written)
    if dropped:
        turn.parts.append(render.DECK_POINTS_REJECTED)
    group = _draft_group(turn, course, lesson) if asked.attributed else None
    deck = suggested_deck_plan(
        written, course_title=course_title, group=group, searched=searched, about=about
    )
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
    turn.parts.append(render.deck_suggested(searched, about))
    _say_differs(turn, "slides", lesson, asked)
    built = result.data["slides"]
    if count is not None and count > DECK_TOTAL_MAX:
        turn.parts.append(render.slides_capped(count, built, DECK_TOTAL_MAX))
    elif count is not None and count < DECK_TOTAL_MIN:
        turn.parts.append(render.slides_raised(count, built))
    elif total is not None and built < total:
        turn.parts.append(render.slides_fewer(total, built))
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
        # The offline stand-in has no text to announce: ask for it, the other kinds go on.
        return _model_failed(turn, exc, "save_draft", render.ANNOUNCEMENT_NEEDS_TEXT)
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
