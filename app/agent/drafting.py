"""Draft bodies the server builds without the model: lesson plan stages and an assignment
quoted from course materials.

Pure functions: no database access and no model calls (`base_document` gets a loader).
"""

import re
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, field_validator

from app.export.pptx import BULLET_CHARS, ExplanationSlide, PresentationPlan
from app.sources.materials import Section, SectionHit
from app.sources.text import stem_tokens

STAGE_TITLES = (
    "Организационный момент и цели",
    "Объяснение темы с примером",
    "Практическая работа",
    "Разбор результатов и типичных ошибок",
    "Итоги и домашнее задание",
)

MIN_LESSON_MINUTES = 30
SECTION_TEXT_LIMIT = 1200

# Role of a section by its title, checked in this order; the first matching role wins.
_ROLE_MARKERS = (
    ("task", ("задани", "услови")),
    ("format", ("формат", "сдач")),
    ("criteria", ("критери", "шкал", "оценива")),
)

_NO_FORMAT = "В материалах курса не указан. Уточните его перед публикацией."
_NO_CRITERIA = "В материалах курса не указаны. Уточните их перед публикацией."
_SUGGESTIONS_HEADER = (
    "Предложения преподавателю (нет в материалах курса, проверьте перед публикацией)"
)


def stage_durations(total: int) -> list[int]:
    """Minutes of the five stages; they sum to exactly `total`."""
    if total < MIN_LESSON_MINUTES:
        raise ValueError(f"a lesson of {total} minutes is too short for a staged plan")
    rest = total - 10
    explain = 5 * round(rest * 0.25 / 5)
    review = 5 * round(rest * 0.2 / 5)
    return [5, explain, rest - explain - review, review, 5]


class LessonPlanFields(BaseModel):
    results: str
    intro: str
    explain: str
    practice: str
    review: str
    wrapup: str
    activity: str


def lesson_plan_body(
    lesson: dict[str, Any],
    fields: LessonPlanFields,
    *,
    asked: str | None = None,
    note: str | None = None,
) -> str:
    """The plan of the lesson; `note` follows the lesson line. `asked` is the topic the teacher
    named when it is not the lesson's own («по агрегации»): the topic line says both."""
    total = lesson["duration_minutes"]
    topic = f"Тема: {lesson['topic']}"
    if asked:
        topic += f" (по расписанию); план — {asked}, как вы просили."
    texts = (fields.intro, fields.explain, fields.practice, fields.review, fields.wrapup)
    stages = [
        f"{n}. {title} — {minutes} мин. {text}"
        for n, (title, minutes, text) in enumerate(
            zip(STAGE_TITLES, stage_durations(total), texts, strict=True), start=1
        )
    ]
    return "\n".join(
        [
            topic,
            f"Занятие: {lesson['date']}, {lesson['time']}, {lesson['kind']},"
            f" группа {lesson['group']}, аудитория {lesson['room']}. Длительность: {total} мин.",
            *(["", note] if note else []),
            "",
            "Учебные результаты",
            fields.results,
            "",
            "Этапы",
            *stages,
            f"Итого: {total} мин.",
            "",
            "Практическая активность",
            fields.activity,
        ]
    )


@dataclass(frozen=True)
class Requirements:
    document_title: str | None  # None when no document has a task section
    task: Section | None
    format: Section | None
    criteria: Section | None
    fallback: Section | None  # the top hit, used when there is no task section

    @property
    def sections(self) -> list[Section]:
        """The sections actually quoted, in body order."""
        if self.task is not None:
            return [s for s in (self.task, self.format, self.criteria) if s is not None]
        return [self.fallback] if self.fallback is not None else []


def _role(section_title: str) -> str | None:
    title = section_title.lower()
    for role, markers in _ROLE_MARKERS:
        if any(marker in title for marker in markers):
            return role
    return None


def _document_key(anchor: str) -> tuple[str, str]:
    """(course_id, slug) of an anchor `course_id/slug#section`."""
    document = anchor.split("#", 1)[0]
    course_id, slug = document.split("/", 1)
    return course_id, slug


def _as_section(hit: SectionHit | Section) -> Section:
    if isinstance(hit, Section):
        return hit
    return Section(
        anchor=hit.anchor,
        course_id=hit.course_id,
        document_slug=_document_key(hit.anchor)[1],
        document_title=hit.document_title,
        section_title=hit.section_title,
        text=hit.text,
    )


def base_document(
    hits: Sequence[SectionHit], load: Callable[[str, str], list[Section]]
) -> list[Section]:
    """Sections of the first document, by hit rank, that has a task section; else `[]`."""
    seen: set[tuple[str, str]] = set()
    for hit in hits:
        key = _document_key(hit.anchor)
        if key in seen:
            continue
        seen.add(key)
        sections = load(*key)
        if any(_role(section.section_title) == "task" for section in sections):
            return sections
    return []


def _by_role(sections: Sequence[Section]) -> dict[str, Section]:
    """The first section of each role, in document order."""
    by_role: dict[str, Section] = {}
    for section in sections:
        role = _role(section.section_title)
        if role is not None:
            by_role.setdefault(role, section)
    return by_role


def find_requirements(
    hits: Sequence[SectionHit | Section],
    base_sections: Sequence[Section],
    *,
    format_override: Section | None = None,
) -> Requirements:
    """`format_override` is the format section the teacher chose over the base one (D5)."""
    by_role = _by_role(base_sections)
    if "task" in by_role:
        return Requirements(
            document_title=base_sections[0].document_title,
            task=by_role["task"],
            format=format_override or by_role.get("format"),
            criteria=by_role.get("criteria"),
            fallback=None,
        )
    return Requirements(
        document_title=None,
        task=None,
        format=None,
        criteria=None,
        fallback=_as_section(hits[0]) if hits else None,
    )


def _quoted_block(header: str, section: Section) -> str:
    return f"{header}\n{section.text}\nИсточник: {section.ref().title}"


def assignment_body(requirements: Requirements, suggestions: str | None) -> str:
    blocks: list[str] = []
    if requirements.task is not None:
        blocks.append(_quoted_block("Условие", requirements.task))
        blocks.append(
            _quoted_block("Формат сдачи", requirements.format)
            if requirements.format is not None
            else f"Формат сдачи\n{_NO_FORMAT}"
        )
        blocks.append(
            _quoted_block("Критерии и шкала", requirements.criteria)
            if requirements.criteria is not None
            else f"Критерии и шкала\n{_NO_CRITERIA}"
        )
    elif requirements.fallback is not None:
        blocks.append(_quoted_block("Требования из материалов курса", requirements.fallback))
    if suggestions and suggestions.strip():
        blocks.append(f"{_SUGGESTIONS_HEADER}\n{suggestions.strip()}")
    return "\n\n".join(blocks)


def context_sections(
    hits: Sequence[SectionHit | Section],
    base_sections: Sequence[Section],
    *,
    limit_chars: int = 3500,
) -> list[Section]:
    """Base document sections in order, then the other hits by rank, each text cut to
    1200 characters. The set stops before the section that would take the total length
    over `limit_chars`; the first section is always kept."""
    context: list[Section] = []
    seen: set[str] = set()
    total = 0
    for item in [*base_sections, *hits]:
        if item.anchor in seen:
            continue
        seen.add(item.anchor)
        section = _as_section(item)
        section = section.model_copy(update={"text": section.text[:SECTION_TEXT_LIMIT]})
        if context and total + len(section.text) > limit_chars:
            break
        context.append(section)
        total += len(section.text)
    return context


_LIST_MARKER = re.compile(r"^(?:[-*•]|\d+[.)])(?:\s+|$)")
_INLINE_CODE = re.compile(r"`([^`\n]+)`")
_FIRST_SENTENCE = re.compile(r"^.+?[.!?…](?=\s|$)", re.DOTALL)
_CODE_BLOCK = re.compile(r"^```[^\n]*\n(.*?)\n```", re.MULTILINE | re.DOTALL)
NO_TASK = "В материалах курса не найдено практическое задание. Добавьте его вручную."
DEFAULT_TOPIC = "Презентация"


def shorten(text: str, limit: int = BULLET_CHARS) -> str:
    """`text` cut at the last word boundary within `limit` characters with «…» added; a text
    without a space there is cut hard. The result is at most `limit` characters."""
    if len(text) <= limit:
        return text
    cut = text[: limit - 1]
    if " " in cut:
        cut = cut[: cut.rfind(" ")].rstrip()
    return f"{cut}…"


def _bullet(text: str) -> str:
    """One slide line: list marker and inline code marks removed, cut if too long; may be ""."""
    return shorten(_INLINE_CODE.sub(r"\1", _LIST_MARKER.sub("", text.strip())).strip())


def _lines(text: str) -> list[str]:
    """The non-blank slide lines of a section text."""
    return [line for line in map(_bullet, text.splitlines()) if line]


def _items(text: str) -> list[str]:
    """The slide lines of a section text; a list item keeps the mark «- », so the deck can show
    the items under a line ending with «:» as second-level bullets."""
    lines = []
    for raw in text.splitlines():
        if not _LIST_MARKER.match(raw.strip()):
            line = _bullet(raw)
        elif line := shorten(_bullet(raw), BULLET_CHARS - 2):
            line = f"- {line}"
        if line:
            lines.append(line)
    return lines


def first_sentence(text: str) -> str:
    """The first sentence as one line, list marker and inline code marks removed."""
    text = " ".join(text.split())
    found = _FIRST_SENTENCE.match(text)
    return _bullet(found[0] if found else text)


_WORD = re.compile(r"\w{3,}")


def topic_words(*texts: str) -> list[str]:
    """The words of three letters or more of the texts, lower-cased, each once, in order."""
    return list(dict.fromkeys(w.lower() for text in texts for w in _WORD.findall(text)))


def _topical_code(sections: Sequence[Section], words: Sequence[str]) -> tuple[Section, str] | None:
    """The code block, with its section, whose code holds the most distinct words as whole
    words (case aside); a tie keeps the first in order; None when no block holds one."""
    patterns = [re.compile(rf"(?<!\w){re.escape(word)}(?!\w)", re.IGNORECASE) for word in words]
    best: tuple[Section, str] | None = None
    most = 0
    for section in sections:
        for block in _CODE_BLOCK.finditer(section.text):
            count = sum(1 for pattern in patterns if pattern.search(block[1]))
            if count > most:
                best, most = (section, block[1]), count
    return best


def _goals_section(base_sections: Sequence[Section]) -> Section | None:
    """The base document's first goals section if it has a line: the goals slide quotes it."""
    section = next((s for s in base_sections if "цел" in s.section_title.lower()), None)
    return section if section is not None and _lines(section.text) else None


def points_context(base_sections: Sequence[Section], context: Sequence[Section]) -> list[Section]:
    """The context without the goals section the goals slide quotes, so the model's points do
    not restate the goals; the whole context if that leaves nothing."""
    goals = _goals_section(base_sections)
    rest = [s for s in context if goals is None or s.anchor != goals.anchor]
    return rest or list(context)


def _titled_code(sections: Sequence[Section], stems: set[str]) -> tuple[Section, str] | None:
    """The first code block of the first section whose title shares a stem with `stems`."""
    for section in sections:
        if stems & set(stem_tokens(section.section_title)):
            if block := _CODE_BLOCK.search(section.text):
                return section, block[1]
    return None


def slides_plan(
    *,
    topic: str,
    course_title: str,
    group: str | None,
    base_sections: Sequence[Section],
    context: Sequence[Section],
    points: Sequence[str],
    format_override: Section | None = None,
    search: str = "",
    lookup: Callable[[str], Sequence[Section | SectionHit]] | None = None,
) -> tuple[PresentationPlan, list[Section]]:
    """The deck and the sections quoted on it, in slide order and each once.

    Everything is quoted from the materials except the model's points; an empty section, or no
    point left, falls back to the next rule, so no slide is ever empty. `format_override` is the
    format section the teacher chose over the base one (D5).

    The example is the code block of the context whose code holds the most words of the topic
    and of the plan's `search` as whole words (a tie: the first); without one, the same among
    the sections `lookup` finds for those words (no words, no lookup); without one, the first
    block of a section whose title shares a stem with those words, in the context, then among
    the looked-up sections; without one, the first code block of the context; else none.
    """
    title = _bullet(topic) or DEFAULT_TOPIC
    quoted: list[Section] = []
    goals_section = _goals_section(base_sections)
    intro = base_sections[0] if base_sections else (context[0] if context else None)
    goals = _lines(goals_section.text) if goals_section is not None else []
    if goals_section is not None:
        quoted.append(goals_section)
    elif intro is not None and (first := first_sentence(intro.text)):
        goals = [first]
        quoted.append(intro)
    else:
        goals = [_bullet(f"Тема занятия: {title}")]
    words = topic_words(topic, search)
    stems = set(stem_tokens(" ".join(words)))
    found = _topical_code(context, words)
    looked_up: list[Section] = []
    if found is None and lookup is not None and words:
        looked_up = [_as_section(s) for s in lookup(" ".join(words))]
        found = _topical_code(looked_up, words)
    found = found or _titled_code(context, stems) or _titled_code(looked_up, stems)
    if found is None:
        found = next(
            ((s, m[1]) for s in context if (m := _CODE_BLOCK.search(s.text)) is not None), None
        )
    example: str | None = None
    if found is not None:
        section, example = found
        quoted.append(section)
    by_role = _by_role(base_sections)
    if format_override is not None:
        by_role["format"] = format_override
    practice = _items(by_role["task"].text) if "task" in by_role else []
    if practice:
        quoted.append(by_role["task"])
    else:
        practice = [NO_TASK]
    if "format" in by_role and (first := first_sentence(by_role["format"].text)):
        practice.append(first)
        quoted.append(by_role["format"])
    deck = PresentationPlan(
        title=title,
        subtitle=_bullet(", ".join(filter(None, [course_title, group and f"группа {group}"])))
        or title,
        goals=goals,
        explanation=list(points) or [_bullet(f"Тема занятия: {title}")],
        example=example,
        practice=practice,
    )
    unique = list({section.anchor: section for section in quoted}.values())
    return deck, unique


# --- a deck and a lesson plan on a topic the materials do not have ------------------------------

DECK_TOTAL_MIN = 5  # a slide count the teacher names is kept within these, all slides counted
DECK_TOTAL_MAX = 12
DECK_FRAME_SLIDES = 4  # the title, goals, practice and notice slides around the explanation
NO_SUGGESTED_TASK = "Практическое задание не предложено. Добавьте его вручную."
# The first slide of a deck the model wrote says so: the last slide may be dropped.
MODEL_DECK_LABEL = "Предложение ассистента, не из материалов курса"


class DeckSlide(BaseModel):
    title: str
    points: list[str]
    example: str = ""


class SuggestedDeck(BaseModel):
    """A deck the model wrote on a topic the course materials do not have (`compose.deck`)."""

    title: str
    goals: list[str]
    slides: list[DeckSlide]
    practice: list[str]


def where(course_title: str | None) -> str:
    """Where the materials were searched: one course's, or every course of the teacher."""
    return f"в материалах курса «{course_title}»" if course_title else "в материалах ваших курсов"


def nothing_on(searched: str, about: str) -> str:
    """«В материалах курса «Базы данных» ничего нет по нормализации»: `searched` is `where`,
    `about` the topic as the teacher named it."""
    return f"{searched[:1].upper()}{searched[1:]} ничего нет {about}"


def deck_notice(searched: str, about: str) -> list[str]:
    """The last slide of a deck the model wrote: its content is not the course's."""
    return [
        shorten(f"{nothing_on(searched, about)}."),
        "Содержание презентации — предложение ассистента, а не материал курса.",
        "Проверьте его перед занятием и при необходимости исправьте.",
        "Свой материал по теме можно добавить в разделе «Материалы».",
    ]


def suggested_plan_note(searched: str, about: str) -> str:
    """The line under the lesson of a plan whose stages the model wrote."""
    return (
        f"Этапы плана — предложение ассистента: {searched} ничего нет {about}."
        " Проверьте план перед занятием."
    )


def suggested_deck_plan(
    deck: SuggestedDeck,
    *,
    course_title: str | None,
    group: str | None,
    searched: str,
    about: str,
) -> PresentationPlan:
    """The deck the model wrote, on slides: its explanation slides, then the practice and the
    notice. The title slide names the course and group only when the teacher named or implied
    them, and is labelled. An empty part gets a fixed line, so no slide is ever empty."""
    title = _bullet(deck.title) or DEFAULT_TOPIC
    slides = [
        ExplanationSlide(
            title=_bullet(slide.title) or title,
            points=points,
            example=slide.example or None,
        )
        for slide in deck.slides
        if (points := [line for line in map(_bullet, slide.points) if line])
    ]
    goals = [line for line in map(_bullet, deck.goals) if line]
    practice = [line for line in map(_bullet, deck.practice) if line]
    scope = _bullet(", ".join(filter(None, [course_title, group and f"группа {group}"])))
    return PresentationPlan(
        title=title,
        subtitle=scope or MODEL_DECK_LABEL,
        label=MODEL_DECK_LABEL if scope else None,
        goals=goals or [_bullet(f"Тема занятия: {title}")],
        explanation=[] if slides else [_bullet(f"Тема занятия: {title}")],
        slides=slides,
        practice=practice or [NO_SUGGESTED_TASK],
        notice=deck_notice(searched, about),
    )


# Submission file formats named in a section (D5); a bare «SQL» is the course's subject, not a
# file, so SQL counts only as «SQL-файл» or «.sql».
_FORMAT_MARKERS = (
    ("sql", re.compile(r"(?<!\w)sql-файл|\.sql(?!\w)", re.IGNORECASE)),
    ("pdf", re.compile(r"(?<!\w)pdf(?!\w)", re.IGNORECASE)),
    ("csv", re.compile(r"(?<!\w)csv(?!\w)", re.IGNORECASE)),
    ("docx", re.compile(r"(?<!\w)docx(?!\w)", re.IGNORECASE)),
    ("zip", re.compile(r"(?<!\w)zip(?!\w)", re.IGNORECASE)),
)
FORMAT_NAMES = frozenset(name for name, _ in _FORMAT_MARKERS)


def submission_formats(text: str) -> set[str]:
    """The file formats `text` names: sql, pdf, csv, docx, zip."""
    return {name for name, marker in _FORMAT_MARKERS if marker.search(text)}


# A word about handing a work in, at the start of a word: «сдача», «присылайте», «загрузите»,
# «отправьте», «принимаются», «оформляется». «Формат» alone is not one: a lecture's slides «в
# формате PDF» are no submission. The limit: «Файл должен быть в формате PDF» is not seen either.
_SUBMISSION_CUE = re.compile(
    r"(?<!\w)(?:сда|присла|присыла|загруз|загруж|отправ|принима|оформл)", re.IGNORECASE
)
# Sentences end with «.», «!», «?» or «…» before a space, or at a line break; «practice4.sql»
# stays whole.
_SENTENCE_BREAK = re.compile(r"(?<=[.!?…])\s+|\n+")
# A numbered work: «практика 4», «практике 4», «тема 3», «лабораторная 2», «задание 1».
_WORK_REFERENCE = re.compile(
    r"(?<!\w)(практик|тем|лабораторн|задани)\w*\s+(\d+)(?!\d)", re.IGNORECASE
)


def names_submission_format(section: Section | SectionHit) -> bool:
    """Whether the section names a file format and speaks about submission: its title has a
    submission word («Формат сдачи»), or so does a sentence that names the format."""
    if not submission_formats(section.text):
        return False
    if _SUBMISSION_CUE.search(section.section_title):
        return True
    return any(
        _SUBMISSION_CUE.search(sentence) and submission_formats(sentence)
        for sentence in _SENTENCE_BREAK.split(section.text)
    )


def _works(section: Section | SectionHit) -> set[tuple[str, str]]:
    """The numbered works the document title, the section title and its first sentence name."""
    parts = (section.document_title, section.section_title, first_sentence(section.text))
    return {
        (noun.lower(), number) for part in parts for noun, number in _WORK_REFERENCE.findall(part)
    }


def _same_work(first: Section | SectionHit, second: Section | SectionHit) -> bool:
    """False only when both sections name numbered works and share none."""
    first_works, second_works = _works(first), _works(second)
    return not (first_works and second_works) or bool(first_works & second_works)


def format_conflict(
    sections: Sequence[Section | SectionHit],
) -> tuple[Section | SectionHit, Section | SectionHit] | None:
    """The first pair, in the given order, of sections of one course that speak about
    submission, name different file formats and can be about the same work; None when the
    materials agree."""
    named = [
        (section, submission_formats(section.text))
        for section in sections
        if names_submission_format(section)
    ]
    for index, (first, first_formats) in enumerate(named):
        for second, second_formats in named[index + 1 :]:
            if (
                first.anchor != second.anchor
                and first.course_id == second.course_id
                and first_formats != second_formats
                and _same_work(first, second)
            ):
                return first, second
    return None


class LineEdit(BaseModel):
    line: int  # number of a non-empty line, from 1; 0 means «add to the draft»
    text: str = ""  # the new text of that line; empty deletes the line

    @field_validator("text")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()


_EXTRA_EMPTY_LINES = re.compile(r"\n{3,}")


def _tidy(body: str) -> str:
    return _EXTRA_EMPTY_LINES.sub("\n\n", body).strip()


def insert_addition(body: str, text: str) -> str:
    """The body with `text` added; it belongs to the assignment, so before the suggestions."""
    index = body.find(_SUGGESTIONS_HEADER)
    if index == -1:
        return _tidy(f"{body.rstrip()}\n\n{text}")
    return _tidy(f"{body[:index]}{text}\n\n{body[index:]}")


def _bounded(old: str, core: str) -> re.Pattern[str]:
    """`core` with word boundaries where `old` starts or ends with a letter or digit."""
    head = r"(?<!\w)" if re.match(r"\w", old) else ""
    tail = r"(?!\w)" if re.search(r"\w$", old) else ""
    return re.compile(f"{head}{core}{tail}")


def replace_text(body: str, old: str, new: str) -> str | None:
    """Every occurrence of `old` replaced, exact or across whitespace; None if there is none.

    A letter or digit at an edge of `old` needs a word boundary there: «6» is not replaced
    inside «16:00» or «practice6.sql».
    """
    words = old.split()
    if not words:
        return None
    for core in (re.escape(old), r"\s+".join(re.escape(word) for word in words)):
        pattern = _bounded(old, core)
        if pattern.search(body):
            return _tidy(pattern.sub(lambda _: new, body))
    return None


def numbered_lines(body: str) -> list[str]:
    """The non-empty lines in order, without trailing spaces; line n is item n - 1."""
    return [line.rstrip() for line in body.splitlines() if line.strip()]


def replace_line(body: str, number: int, text: str) -> str | None:
    """Line `number` of `numbered_lines` replaced (deleted if `text` is empty); 0 adds `text`."""
    if number == 0:
        return insert_addition(body, text) if text else None
    lines = body.splitlines()
    positions = [index for index, line in enumerate(lines) if line.strip()]
    if not 1 <= number <= len(positions):
        return None
    index = positions[number - 1]
    lines[index : index + 1] = [text] if text else []
    return _tidy("\n".join(lines))


# --- what an edit must leave as it is: quotes from the materials and the server's own lines ----

# The headers of `assignment_body`.
_QUOTE_HEADERS = frozenset(
    {"Условие", "Формат сдачи", "Критерии и шкала", "Требования из материалов курса"}
)
_SERVER_LINES = _QUOTE_HEADERS | {_NO_FORMAT, _NO_CRITERIA, _SUGGESTIONS_HEADER}
_SOURCE_PREFIX = "Источник: "
_LIST_MARK = re.compile(r"^\s*(?:[-*•]|\d{1,2}[.)])\s+")
REPEAT_CHARS = 20  # shorter lines («Этапы», «Условие») may well recur in a new text


@dataclass(frozen=True)
class Quote:
    """A block `assignment_body` quoted from the materials: header, section text, source."""

    header: str
    source: str  # the quoted section's title
    lines: range  # indexes in `body.splitlines()`, from the header to «Источник: …»


def quotes(body: str, source_titles: Collection[str]) -> list[Quote]:
    """The quoted blocks of a body whose «Источник: …» names one of the draft's sources."""
    lines = body.splitlines()
    found: list[Quote] = []
    top = 0
    for index, line in enumerate(lines):
        source = line.removeprefix(_SOURCE_PREFIX).strip()
        if not line.startswith(_SOURCE_PREFIX) or source not in source_titles:
            continue
        header = _header_above(lines, top, index)
        if header is not None:
            found.append(Quote(lines[header].strip(), source, range(header, index + 1)))
        top = index + 1
    return found


def _header_above(lines: Sequence[str], top: int, source: int) -> int | None:
    """The nearest quote header above the «Источник: …» line at `source`, not above `top`.

    None when a line the server wrote that is no header comes first: the placeholder of a
    missing format or the suggestions' header belongs to no quote.
    """
    for index in range(source - 1, top - 1, -1):
        line = lines[index].strip()
        if line in _QUOTE_HEADERS:
            return index
        if line in _SERVER_LINES:
            return None
    return None


def quote_at(body: str, number: int, source_titles: Collection[str]) -> Quote | None:
    """The quoted block line `number` of `numbered_lines` belongs to, if any."""
    positions = [index for index, line in enumerate(body.splitlines()) if line.strip()]
    if not 1 <= number <= len(positions):
        return None
    return next((q for q in quotes(body, source_titles) if positions[number - 1] in q.lines), None)


def kept_lines(body: str, source_titles: Collection[str]) -> set[int]:
    """Indexes of the lines a shortening leaves verbatim: quotes and the server's own lines."""
    kept = {index for quote in quotes(body, source_titles) for index in quote.lines}
    lines = body.splitlines()
    return kept | {index for index, line in enumerate(lines) if line.strip() in _SERVER_LINES}


def own_segments(body: str, source_titles: Collection[str]) -> list[range]:
    """The runs of lines between the kept ones that have text: what a shortening may rewrite."""
    lines = body.splitlines()
    kept = kept_lines(body, source_titles)
    segments: list[range] = []
    start = 0
    while start < len(lines):
        end = start
        while end < len(lines) and end not in kept:
            end += 1
        filled = [index for index in range(start, end) if lines[index].strip()]
        if filled:
            segments.append(range(filled[0], filled[-1] + 1))
        start = end + 1
    return segments


def replace_segments(body: str, segments: Sequence[range], texts: Sequence[str]) -> str:
    """The body with each segment of `own_segments` replaced by its new text."""
    lines = body.splitlines()
    for segment, text in sorted(zip(segments, texts, strict=True), key=lambda p: -p[0].start):
        lines[segment.start : segment.stop] = text.splitlines()
    return _tidy("\n".join(lines))


def _comparable(line: str) -> str:
    return " ".join(_LIST_MARK.sub("", line).split()).casefold().rstrip(".,;:")


def repeated_lines(text: str, lines: Sequence[str]) -> list[str]:
    """The lines of at least REPEAT_CHARS characters that `text` repeats, list marks aside."""
    folded = " ".join(text.split()).casefold()
    return [
        line for line in lines if len(same := _comparable(line)) >= REPEAT_CHARS and same in folded
    ]


_QUOTED = re.compile(r"«[^»]*»|\"[^\"]*\"|“[^”]*”|„[^“”]*[“”]")


def unquoted(text: str) -> str:
    """The request without what it quotes: «Замени «проверьте работу» на …» asks no review."""
    return _QUOTED.sub(" ", text)


def work_named(text: str) -> str | None:
    """The numbered work the text names, as written: «практике 4»."""
    match = _WORK_REFERENCE.search(text)
    return None if match is None else match[0]
