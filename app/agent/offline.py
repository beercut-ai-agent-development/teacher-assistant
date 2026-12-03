"""A deterministic stand-in for the model.

`OfflineLLM` answers the agent's own requests, recognised by their system message, so a turn
runs without the gateway. It never invents a fact: every text it returns is either a fixed
neutral phrase or text copied from the request it was given.
"""

import json
import re
from datetime import date, datetime
from typing import Any

from app.agent import compose, render
from app.agent.grounding import END_OF_DAY, named_deadline, stated_dates, stated_times
from app.agent.intents import has_publish_intent
from app.agent.plan import PLAN_RULES, TurnPlan, asks_to_create
from app.clock import TZ
from app.llm.client import ChatMessage, LLMError, LLMResponse, ToolSpec
from app.sources.text import STOP_WORDS, stem_tokens

ANSWER_CHARS = 300
SEARCH_WORDS = 8
ANNOUNCEMENT_PREFIX = "Уважаемые студенты! "
LESSON_PLAN_FIELDS = {
    "results": "Студенты разбирают тему занятия; студенты применяют её на практике.",
    "intro": "Преподаватель называет тему и цели занятия.",
    "explain": "Преподаватель объясняет тему по материалам курса.",
    "practice": "Студенты выполняют практическую часть по материалам курса.",
    "review": "Преподаватель разбирает результаты и типичные ошибки.",
    "wrapup": "Преподаватель подводит итоги и называет домашнее задание.",
    "activity": "Студенты выполняют упражнение по теме занятия и показывают результат.",
}
SUGGESTIONS = (
    "- Проверьте решение на небольшом примере данных.\n- Сверьте результат с требованиями задания."
)
SLIDES_REPLY = {
    "points": [
        "Тема занятия разобрана в материалах курса.",
        "Пример ниже показывает, как применить тему на практике.",
        "Практическое задание закрепляет разобранный материал.",
    ]
}
REVIEW_COMMENT = "Сверьте работу с критериями задания и исправьте пункты, где ничего не найдено."
# The stand-in's chat reply is the server's own list: it states nothing to label.
SMALL_TALK = render.CAPABILITIES

_WORD = re.compile(r"\w+")
_NOW = re.compile(r"^Сейчас (\d{2}\.\d{2}\.\d{4})", re.MULTILINE)
_COURSES_LINE = re.compile(r"^Курсы преподавателя: (.*)$", re.MULTILINE)
_COURSE = re.compile(r"«([^»]+)»(?: \(группы: ([^)]*)\))?")
_SENTENCE_END = re.compile(r"[.!?…](?=\s|$)")
_FIRST_SECTION = re.compile(r"^\[1\] [^\n]*\n", re.MULTILINE)
_NEXT_SECTION = re.compile(r"\n\n\[2\] ")
# A verb of adding and its object («добавь в задание»); without a colon it may stand anywhere.
_ADDITION_VERB = re.compile(
    r"(?:^|(?<=\s))(?:добав|допиш|дополн|припиш|впиш)\w*"
    r"(?:\s+в\s+(?:задани|текст|объявлени|черновик|план|конец)\w*)?(?:\s+|$)",
    re.IGNORECASE,
)

# A fragment to add holds no instruction to the editor and is more than the edited object.
_INSTRUCTION_VERB = re.compile(
    r"(?<!\w)(?:добав|дополн|сдела|измени|исправ|убер|удал|замен|перепиш|сократ|уточн|поправ)",
    re.IGNORECASE,
)
_BARE_OBJECT = re.compile(
    r"(?:(?:в|к|это|этот|эту|этого|мой|моё|мою|наш|наше|нашу|текущ\w*)\s+)?"
    r"(?:задани|текст|черновик|объявлени|план)\w*",
    re.IGNORECASE,
)
_POLITE_TAIL = re.compile(r"[\s,;:]*(?<!\w)пожалуйста[\s.!?]*$", re.IGNORECASE)

SCHEDULE_CUES = (
    ("сегодня", "today"),
    ("завтра", "tomorrow"),
    ("недел", "week"),
    ("ближайш", "next"),
    ("следующ", "next"),
)
LESSON_PLAN_OBJECTS = ("заняти", "пар", "урок")  # «план занятия», «план пары», «план урока»
_ASSIGNMENT_CUES = ("задани", "домашк", "домашн")
_SLIDES_CUES = ("слайд", "презентаци")
# «преза», «презу», «презка», «презуха»: the slang for a deck, as whole words («президент» is not).
_SLIDES_SLANG = re.compile(r"през(?:а|у|ы|е|ой|ам|ами|ах|к[аиуеой]\w*|ух\w*)")
_EDIT_CUES = ("измени", "поправ", "исправ", "замени", "добав", "допиш", "убери", "удали")
_DEADLINE_CUES = ("срок", "дедлайн")
_COURSE_WORDS = frozenset({"курс", "курса", "курсе", "курсу", "курсом"})
_CONTENT_WORDS = frozenset({"сдавать", "сдать", "тема"})
_QUESTION_WORDS = frozenset(
    {"что", "как", "какой", "какая", "какие", "какое", "когда", "где", "сколько"}
)
_QUESTION_OPENINGS = (("есть", "ли"), ("в", "каком"))
_SHOW_VERBS = frozenset({"покажи", "открой", "найди", "расскажи"})
_CONTENT_CUES = ("задани", "критери", "срок", "дедлайн", "формат", "практик", "лекци")


def _courses(context: str) -> list[tuple[str, list[str]]]:
    """(title, groups) of the planner context line «Курсы преподавателя: …»."""
    line = _COURSES_LINE.search(context)
    if line is None:
        return []
    return [
        (match[1], [g.strip() for g in match[2].split(",")] if match[2] else [])
        for match in _COURSE.finditer(line[1])
    ]


def _today(context: str) -> date | None:
    """The stand date of the context line «Сейчас …»; None if that line is malformed."""
    now = _NOW.search(context)
    if now is None:
        return datetime.now(TZ).date()
    try:
        return datetime.strptime(now[1], "%d.%m.%Y").date()
    except ValueError:
        return None


def _deadline(text: str, today: date | None) -> str:
    """The deadline the text names in words («до пятницы»), otherwise the earliest date it
    states, at its earliest stated time or 23:59."""
    if today is None:
        return ""
    named = named_deadline(text, today)
    if named is not None:
        return f"{named.at:%d.%m.%Y %H:%M}"
    dates = stated_dates(text, today)
    if not dates:
        return ""
    hour, minute = min(stated_times(text, today), default=END_OF_DAY)
    return f"{min(dates):%d.%m.%Y} {hour:02d}:{minute:02d}"


def _make(words: list[str]) -> list[str]:
    make = []
    if any(
        word == "план" and following.startswith(LESSON_PLAN_OBJECTS)
        for word, following in zip(words, [*words[1:], ""], strict=True)
    ):
        make.append("lesson_plan")
    if any(word.startswith(_ASSIGNMENT_CUES) for word in words):
        make.append("assignment")
    if any(word.startswith("объявлени") for word in words):
        make.append("announcement")
    if any(word.startswith(_SLIDES_CUES) or _SLIDES_SLANG.fullmatch(word) for word in words):
        make.append("slides")
    return make


def _search(text: str, group: str, course: str) -> str:
    """The message without stop words, the group and the course's words."""
    if group:
        text = re.sub(re.escape(group), " ", text, flags=re.IGNORECASE)
    course_stems = set(stem_tokens(course))
    kept = [
        word
        for word in _WORD.findall(text)
        if word.lower() not in STOP_WORDS
        and word.lower() not in _COURSE_WORDS
        and not word.lower().startswith(_EDIT_CUES)
        and not (course_stems and set(stem_tokens(word)) <= course_stems)
        and not asks_to_create(word)
        and not has_publish_intent(word)
    ]
    return " ".join(kept[:SEARCH_WORDS])


def offline_plan(text: str, context: str) -> TurnPlan:
    """The turn plan read from the teacher's words by fixed rules; `context` is the planner's
    context lines (the courses and groups, the stand time)."""
    words = _WORD.findall(text.lower().replace("ё", "е"))
    schedule = next(
        (period for cue, period in SCHEDULE_CUES if any(w.startswith(cue) for w in words)),
        "none",
    )
    publish = has_publish_intent(text)
    edit_verb = any(word.startswith(_EDIT_CUES) for word in words)
    deadline = (
        _deadline(text, _today(context))
        if any(word.startswith(_DEADLINE_CUES) for word in words)
        else ""
    )
    # A question, a request to show, or a message that edits, publishes or sets a deadline
    # makes nothing unless it asks to make something.
    not_a_creation = (
        "?" in text
        or (words[0] if words else "") in _QUESTION_WORDS | _SHOW_VERBS
        or tuple(words[:2]) in _QUESTION_OPENINGS
        or edit_verb
        or publish
        or bool(deadline)
    )
    make = _make(words) if asks_to_create(text) or not not_a_creation else []
    folded = text.casefold()
    text_stems = set(stem_tokens(text))
    courses = _courses(context)
    group = next(
        (g for _, groups in courses for g in groups if g.casefold() in folded),
        "",
    )
    course = next(
        (
            title
            for title, _ in courses
            if (stems := set(stem_tokens(title))) and stems <= text_stems
        ),
        "",
    )
    if make:
        about_content = any(kind != "announcement" for kind in make)
    else:
        about_content = any(
            word in _CONTENT_WORDS or word.startswith(_CONTENT_CUES) for word in words
        )
    return TurnPlan(
        schedule=schedule,
        search=_search(text, group, course) if about_content else "",
        course=course,
        group=group,
        make=make,
        edit=edit_verb and not make,
        deadline=deadline,
        publish=publish,
    )


def _data(user: str) -> str:
    """The payload of the request's `<data>` block."""
    start = user.find("<data>\n")
    end = user.rfind("\n</data>")
    return "" if start == -1 or end < start else user[start + len("<data>\n") : end]


def _first_section_quote(user: str) -> str:
    """The beginning of section [1], cut at a sentence end, cited as [1]."""
    data = _data(user)
    header = _FIRST_SECTION.search(data)
    if header is None:
        return ""
    rest = data[header.end() :]
    following = _NEXT_SECTION.search(rest)
    excerpt = (rest if following is None else rest[: following.start()]).strip()[:ANSWER_CHARS]
    ends = list(_SENTENCE_END.finditer(excerpt))
    if ends:
        excerpt = excerpt[: ends[-1].end()]
    excerpt = excerpt.rstrip()
    return f"{excerpt} [1]" if excerpt else ""


def _request(user: str) -> str:
    """The teacher's request of a compose message, without the data block after it."""
    marker = "Просьба преподавателя: "
    start = user.find(marker)
    if start == -1:
        return ""
    request = user[start + len(marker) :]
    data = request.rfind("\n<data>\n")
    return (request if data == -1 else request[:data]).strip()


def _capitalized(text: str) -> str:
    return text[:1].upper() + text[1:]


def _announcement(user: str) -> str:
    """The text after the colon; without one the request is an instruction, not the text."""
    _, colon, body = _request(user).partition(":")
    if not colon or not body.strip():
        raise LLMError("needs_model")
    return f"{ANNOUNCEMENT_PREFIX}{_capitalized(body.strip())}"


def _addition(user: str) -> str:
    """The fragment to add: the text after the colon (a leading verb of adding dropped), or
    without a colon the text after the verb of adding; never the instruction itself."""
    request = _request(user)
    _, colon, after = request.partition(":")
    if colon:
        verb = _ADDITION_VERB.match(after.strip())
        fragment = after.strip()[verb.end() if verb else 0 :]
    else:
        verb = _ADDITION_VERB.search(request)
        fragment = request[verb.end() :] if verb else ""
    fragment = _POLITE_TAIL.sub("", fragment).strip(" ,;:!?-—")
    words = fragment.split()
    if len(words) < 2 or _INSTRUCTION_VERB.search(fragment) or _BARE_OBJECT.fullmatch(fragment):
        raise LLMError("needs_model")  # an instruction, not the text to add
    return _capitalized(fragment)


def _revision(user: str) -> str:
    """Which line to change is the model's judgement: the stand-in does not guess it."""
    raise LLMError("needs_model")


def _not_in_materials(user: str) -> str:
    """A deck or a lesson plan on a topic the materials do not have is the model's own text:
    the stand-in copies nothing and invents nothing."""
    raise LLMError("needs_model")


def _general(user: str) -> str:
    """General knowledge is the model's: the stand-in has none, the server's text stays."""
    raise LLMError("needs_model")


_ANSWERS = {
    compose.ANSWER_SYSTEM: _first_section_quote,
    compose.ANSWER_QUIZ_SYSTEM: _first_section_quote,
    compose.LESSON_PLAN_SYSTEM: lambda user: json.dumps(LESSON_PLAN_FIELDS, ensure_ascii=False),
    compose.SUGGESTIONS_SYSTEM: lambda user: SUGGESTIONS,
    compose.ANNOUNCEMENT_SYSTEM: _announcement,
    compose.ADDITION_SYSTEM: _addition,
    compose.REVISION_SYSTEM: _revision,
    compose.SHORTEN_SYSTEM: _revision,  # what to drop is the model's judgement too
    compose.SLIDES_SYSTEM: lambda user: json.dumps(SLIDES_REPLY, ensure_ascii=False),
    compose.REVIEW_ADVICE_SYSTEM: lambda user: REVIEW_COMMENT,
    compose.DECK_SYSTEM: _not_in_materials,
    compose.SUGGESTED_PLAN_SYSTEM: _not_in_materials,
}
# The chat requests carry the turn's context after their rules; a creative chat ask carries
# its skill after the chat's prompt too.
_CHAT_ANSWERS = {
    compose.SMALL_TALK_SYSTEM: lambda user: SMALL_TALK,
    compose.GENERAL_SYSTEM: _general,
    compose.GENERAL_QUIZ_SYSTEM: _general,
}


class OfflineLLM:
    """Answers the agent's requests by fixed rules; an unknown request gets an empty reply."""

    def complete(
        self,
        messages: list[ChatMessage],
        *,
        tools: list[ToolSpec] | None = None,
        max_tokens: int | None = None,
        temperature: float = 0.0,
        response_format: dict[str, Any] | None = None,
    ) -> LLMResponse:
        system = messages[0].content if messages and messages[0].role == "system" else ""
        # The first user message: a repair request adds another one after it.
        user = next((m.content for m in messages if m.role == "user"), "")
        if system.startswith(PLAN_RULES):
            text = user.removeprefix("Сообщение: ")
            content = offline_plan(text, system[len(PLAN_RULES) :]).model_dump_json()
        else:
            answer = _ANSWERS.get(system) or next(
                (chat for rules, chat in _CHAT_ANSWERS.items() if system.startswith(rules)), None
            )
            content = "" if answer is None else answer(user)
        return LLMResponse(content=content, offline=True)
