"""Draft bodies the server builds without the model: lesson plan stages and an assignment
quoted from course materials.

Pure functions: no database access and no model calls (`base_document` gets a loader).
"""

import difflib
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, field_validator

from app.sources.materials import Section, SectionHit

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


def lesson_plan_body(lesson: dict[str, Any], fields: LessonPlanFields) -> str:
    total = lesson["duration_minutes"]
    texts = (fields.intro, fields.explain, fields.practice, fields.review, fields.wrapup)
    stages = [
        f"{n}. {title} — {minutes} мин. {text}"
        for n, (title, minutes, text) in enumerate(
            zip(STAGE_TITLES, stage_durations(total), texts, strict=True), start=1
        )
    ]
    return "\n".join(
        [
            f"Тема: {lesson['topic']}",
            f"Занятие: {lesson['date']}, {lesson['time']}, {lesson['kind']},"
            f" группа {lesson['group']}, аудитория {lesson['room']}. Длительность: {total} мин.",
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


def find_requirements(
    hits: Sequence[SectionHit | Section], base_sections: Sequence[Section]
) -> Requirements:
    by_role: dict[str, Section] = {}
    for section in base_sections:
        role = _role(section.section_title)
        if role is not None:
            by_role.setdefault(role, section)
    if "task" in by_role:
        return Requirements(
            document_title=base_sections[0].document_title,
            task=by_role["task"],
            format=by_role.get("format"),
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


class DraftEdit(BaseModel):
    find: str = ""  # the fragment to replace or delete; empty means «append»
    text: str = ""  # the new text; empty with a non-empty `find` deletes the fragment

    @field_validator("find", "text")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()


_EXTRA_EMPTY_LINES = re.compile(r"\n{3,}")


_CLOSEST_LINE_RATIO = 0.8


def _closest_line(body: str, find: str) -> tuple[int, int] | None:
    """Span of the non-empty line most like `find` (ratio at least 0.8; the first on a tie)."""
    best: tuple[float, int, int] | None = None
    position = 0
    for line in body.splitlines(keepends=True):
        content = line.rstrip("\r\n")
        if content.strip():
            ratio = difflib.SequenceMatcher(None, find, content.strip()).ratio()
            if ratio >= _CLOSEST_LINE_RATIO and (best is None or ratio > best[0]):
                best = (ratio, position, position + len(content))
        position += len(line)
    return None if best is None else best[1:]


def apply_edit(body: str, edit: DraftEdit) -> str | None:
    """The body with the edit applied, or None when the fragment to replace is not in it."""
    if not edit.find:
        # An addition belongs to the assignment itself, so it goes before the suggestions.
        index = body.find(_SUGGESTIONS_HEADER)
        if index == -1:
            edited = f"{body.rstrip()}\n\n{edit.text}"
        else:
            edited = f"{body[:index]}{edit.text}\n\n{body[index:]}"
    elif edit.find in body:
        edited = body.replace(edit.find, edit.text, 1)
    else:
        pattern = r"\s+".join(re.escape(word) for word in edit.find.split())
        match = re.search(pattern, body)
        span = (match.start(), match.end()) if match else None
        if span is None and "\n" not in edit.find:
            span = _closest_line(body, edit.find)
        if span is None:
            return None
        edited = body[: span[0]] + edit.text + body[span[1] :]
    return _EXTRA_EMPTY_LINES.sub("\n\n", edited).strip()
