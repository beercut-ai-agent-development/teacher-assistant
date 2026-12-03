"""Turn plan: one flat JSON object the model fills per turn from the teacher's words."""

import json
import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, ValidationError, field_validator, model_validator

from app.agent.drafting import FORMAT_NAMES
from app.agent.prompts import WEEKDAYS, CurrentDraft
from app.llm.client import ChatMessage, LLMClient, LLMError
from app.sources.text import stem_tokens

_STRING_FIELDS = ("schedule", "search", "course", "group", "deadline")


class TurnPlan(BaseModel):
    model_config = ConfigDict(extra="ignore")
    schedule: Literal["none", "today", "tomorrow", "week", "next"] = "none"
    search: str = ""
    course: str = ""
    group: str = ""
    make: list[Literal["lesson_plan", "assignment", "announcement", "slides"]] = []
    edit: bool = False
    deadline: str = ""
    publish: bool = False

    @model_validator(mode="before")
    @classmethod
    def _normalise_strings(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        data = dict(data)
        for name in _STRING_FIELDS:
            value = data.get(name)
            if value is None and name in data:
                data[name] = ""
            elif isinstance(value, str):
                data[name] = value.strip()
        return data

    @field_validator("make")
    @classmethod
    def _deduplicate(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(value))


PLAN_RULES = """Ты планируешь работу ассистента преподавателя вуза. По сообщению преподавателя заполни план хода: один JSON-объект без текста вокруг. Отвечать преподавателю не нужно, данные найдёт сервер.

Поля плана:
- schedule: нужно ли расписание. none, today (сегодня), tomorrow (завтра), week (ближайшие 7 дней), next (ближайшее занятие).
- search: запрос к материалам курса, 2–5 ключевых слов. Заполняй всегда, когда вопрос или новая задача касаются содержания курса: что сдавать, задание, критерии, срок сдачи, формат, тема. Пустая строка, если материалы не нужны: разговор, погода, вопрос о расписании, срок, публикация или правка текущего черновика.
- course: название курса, только если оно есть в сообщении преподавателя. Иначе пустая строка, не угадывай.
- group: группа, только если она есть в сообщении преподавателя. Иначе пустая строка.
- make: что создать. lesson_plan (план занятия), assignment (домашнее задание), announcement (объявление), slides (презентация, слайды). Пустой список, если черновик не нужен (стих, шутка, рассказ, идеи, вопросы для контрольной — это ответ в чате) или преподаватель говорит о текущем черновике: срок, публикация, правка текста.
- edit: true, если преподаватель просит изменить текст текущего черновика.
- deadline: срок сдачи, который назвал преподаватель, в виде ДД.ММ.ГГГГ ЧЧ:ММ. Иначе пустая строка, не придумывай срок.
- publish: true, только если преподаватель прямо просит опубликовать.

Примеры:
Сообщение: Какие у меня пары завтра?
{"schedule":"tomorrow","search":"","course":"","group":"","make":[],"edit":false,"deadline":"","publish":false}
Сообщение: Какие критерии оценки лабораторной по индексам?
{"schedule":"none","search":"критерии оценки лабораторная индексы","course":"","group":"","make":[],"edit":false,"deadline":"","publish":false}
Сообщение: Когда сдавать практику по нормализации в группе ЭК-11?
{"schedule":"none","search":"срок сдачи практика нормализация","course":"","group":"ЭК-11","make":[],"edit":false,"deadline":"","publish":false}
Сообщение: Подготовь план занятия и домашнее задание по транзакциям для ЭК-11
{"schedule":"next","search":"транзакции практика задание критерии","course":"","group":"ЭК-11","make":["lesson_plan","assignment"],"edit":false,"deadline":"","publish":false}
Сообщение: Напиши объявление для ЭК-11: в пятницу принести ноутбуки
{"schedule":"none","search":"","course":"","group":"ЭК-11","make":["announcement"],"edit":false,"deadline":"","publish":false}
Сообщение: Поставь срок 10.12.2026 в 20:00 и опубликуй задание
{"schedule":"none","search":"","course":"","group":"","make":[],"edit":false,"deadline":"10.12.2026 20:00","publish":true}
Сообщение: Добавь в задание пункт про оформление кода
{"schedule":"none","search":"","course":"","group":"","make":[],"edit":true,"deadline":"","publish":false}
Сообщение: Напиши стих про SQL
{"schedule":"none","search":"","course":"","group":"","make":[],"edit":false,"deadline":"","publish":false}
Сообщение: Какая погода в Якутске?
{"schedule":"none","search":"","course":"","group":"","make":[],"edit":false,"deadline":"","publish":false}
Сообщение: Придумай 5 вопросов для контрольной по JOIN
{"schedule":"none","search":"JOIN","course":"","group":"","make":[],"edit":false,"deadline":"","publish":false}
Сообщение: Сделай слайды по индексам для ЭК-11
{"schedule":"next","search":"индексы лекция практика","course":"","group":"ЭК-11","make":["slides"],"edit":false,"deadline":"","publish":false}
Сообщение: Спасибо!
{"schedule":"none","search":"","course":"","group":"","make":[],"edit":false,"deadline":"","publish":false}"""  # noqa: E501

PLAN_REPAIR_PROMPT = (
    "Ответ не соответствует формату. Верни один JSON-объект плана"
    " с полями schedule, search, course, group, make, edit, deadline, publish."
)

_SCHEDULES = ["none", "today", "tomorrow", "week", "next"]
_MAKES = ["lesson_plan", "assignment", "announcement", "slides"]

PLAN_RESPONSE_FORMAT: dict[str, Any] = {
    "type": "json_schema",
    "json_schema": {
        "name": "turn_plan",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "schedule": {"type": "string", "enum": _SCHEDULES},
                "search": {"type": "string"},
                "course": {"type": "string"},
                "group": {"type": "string"},
                "make": {"type": "array", "items": {"type": "string", "enum": _MAKES}},
                "edit": {"type": "boolean"},
                "deadline": {"type": "string"},
                "publish": {"type": "boolean"},
            },
            "required": [
                "schedule",
                "search",
                "course",
                "group",
                "make",
                "edit",
                "deadline",
                "publish",
            ],
            "additionalProperties": False,
        },
    },
}

# A request to make something: the imperative of a verb of making or its first person plural
# («составим»), or its infinitive opening the message or after «можешь», «нужно», «давай» and
# the like. A noun («состав задания», «подготовка») asks for nothing.
_CREATION_IMPERATIVE = re.compile(
    r"(?:подготов|состав)ь(?:те)?"
    r"|(?:созда|сдела|сгенериру|придума|разработа|наброса|сформиру)й(?:те)?"
    r"|напиши(?:те)?"
    r"|(?:подготов|состав)им|(?:сдела|придума|разработа|наброса|сформиру|сгенериру)ем"
    r"|создадим|напишем"
)
_CREATION_INFINITIVE = re.compile(
    r"(?:подготови|состави|созда|сдела|написа|сгенерирова|придума|разработа|наброса"
    r"|сформирова)ть"
)
_REQUEST_HELPERS = frozenset(
    """можешь можете сможешь сможете мог могли могла помоги помогите прошу нужно надо
    необходимо хочу хотим хотел хотела хотелось давай давайте""".split()
)
# Past tense and participles of a verb («подготовил», «создано») are not a request.
_NOT_A_REQUEST_ENDINGS = ("л", "ла", "ло", "ли", "н", "на", "но", "ны")
_ADDITION_CUES = ("добав", "допиш", "дополн", "припиш", "впиш", "включи")
_WORD = re.compile(r"\w+")
# A request «замени X на Y» in the teacher's words (spec 3.5), parsed step by step.
_REPLACE_VERB = re.compile(
    r"(?<!\w)(?:замен|поменя|исправ)\w*"
    r"(?:\s+в\s+(?:задани|текст|объявлени|черновик|план)\w*)?\s+",
    re.IGNORECASE,
)
_QUOTE_PAIRS = {"«": "»", "“": "”", '"': '"', "'": "'", "`": "`"}
_NA = re.compile(r"\s+на\s+", re.IGNORECASE)
_SENTENCE_END = re.compile(r"[.!;](?=\s|$)|\n")
_COMMAND_LINK = r"(?:а\s+потом|и\s+потом|и\s+затем|затем|потом|и)"
_COMMAND_TAIL = re.compile(
    rf"(?:\s+{_COMMAND_LINK}\s+|\s*,\s+(?P<linked>{_COMMAND_LINK}\s+)?)"
    r"(?P<verb>(?:опублик|публик|размест|выложи|постав|сохран|отправ|подготов|покаж)\w*)",
    re.IGNORECASE,
)

PREVIOUS_LIMIT = 4  # earlier teacher messages the planner sees
_PREVIOUS_CHARS = 300


@dataclass(frozen=True)
class PlannerContext:
    now: datetime  # local stand time
    courses: Sequence[tuple[str, Sequence[str]]]  # (course title, its groups)
    draft: CurrentDraft | None
    previous: Sequence[str]  # earlier teacher messages, oldest first


def courses_line(courses: Sequence[tuple[str, Sequence[str]]]) -> str:
    if not courses:
        return "Курсы преподавателя: нет доступных курсов."
    parts = [
        f"«{title}» (группы: {', '.join(groups)})" if groups else f"«{title}»"
        for title, groups in courses
    ]
    return f"Курсы преподавателя: {'; '.join(parts)}."


def _draft_line(draft: CurrentDraft | None) -> str:
    if draft is None:
        return "Текущий черновик: нет."
    group = f"для группы {draft.group}" if draft.group else "без группы"
    deadline = (
        "срок не задан" if draft.deadline is None else f"срок {draft.deadline:%d.%m.%Y %H:%M}"
    )
    return f"Текущий черновик: {draft.kind} {group}, курс «{draft.course}», {deadline}."


def build_planner_messages(context: PlannerContext, text: str) -> list[ChatMessage]:
    lines = [
        f"Сейчас {context.now:%d.%m.%Y %H:%M}, {WEEKDAYS[context.now.weekday()]}.",
        courses_line(context.courses),
        _draft_line(context.draft),
    ]
    previous = list(context.previous)[-PREVIOUS_LIMIT:]
    if previous:
        lines.append("Предыдущие сообщения преподавателя (уже выполнены, не планируй их заново):")
        lines.extend(f"- {message[:_PREVIOUS_CHARS]}" for message in previous)
    system = f"{PLAN_RULES}\n\n" + "\n".join(lines)
    return [
        ChatMessage(role="system", content=system),
        ChatMessage(role="user", content=f"Сообщение: {text}"),
    ]


def first_json_object(text: str, start: int = 0) -> dict[str, Any] | None:
    """Return the first balanced JSON object in `text` at or after `start`."""
    decoder = json.JSONDecoder()
    index = text.find("{", start)
    while index != -1:
        try:
            value, _ = decoder.raw_decode(text, index)
        except ValueError:
            value = None
        if isinstance(value, dict):
            return value
        index = text.find("{", index + 1)
    return None


def _parse_plan(content: str) -> TurnPlan | None:
    obj = first_json_object(content)
    if obj is None:
        return None
    try:
        return TurnPlan.model_validate(obj)
    except ValidationError:
        return None


def make_plan(
    llm: LLMClient, context: PlannerContext, text: str, *, constrained: bool = True
) -> TurnPlan:
    """Fill the turn plan with one request, plus one repair request if the reply is unusable."""
    messages = build_planner_messages(context, text)
    response_format = PLAN_RESPONSE_FORMAT if constrained else None
    content = llm.complete(messages, max_tokens=200, response_format=response_format).content or ""
    plan = _parse_plan(content)
    if plan is not None:
        return plan
    messages += [
        ChatMessage(role="assistant", content=content),
        ChatMessage(role="user", content=PLAN_REPAIR_PROMPT),
    ]
    content = llm.complete(messages, max_tokens=200, response_format=response_format).content or ""
    plan = _parse_plan(content)
    if plan is None:
        raise LLMError("bad_response")
    return plan


def _course_named(course: str, texts: Sequence[str]) -> bool:
    folded = course.casefold()
    stems = set(stem_tokens(course))
    return any(
        folded in text.casefold() or (stems and stems <= set(stem_tokens(text))) for text in texts
    )


def ground_plan(plan: TurnPlan, texts: Sequence[str]) -> TurnPlan:
    """Drop a course or group the teacher did not write: the model guesses or copies context."""
    course = plan.course if plan.course and _course_named(plan.course, texts) else ""
    group = plan.group
    if group and not any(group.casefold() in text.casefold() for text in texts):
        group = ""
    return plan.model_copy(update={"course": course, "group": group})


_COURSE_REPLY_FILLERS = frozenset(
    stem_tokens(
        "курс пожалуйста давай конечно выбираю вариант ну про да"
        " хочу нужен возьми пусть будет тогда"
    )
)


_NEGATION = re.compile(r"(?<!\w)не(?!\w)", re.IGNORECASE)


def match_course(text: str, courses: Sequence[dict[str, str]]) -> dict[str, str] | None:
    """The course a clarification reply names, if it names one course and asks nothing else.

    A reply with «не» names no course: «Не анализ данных» refuses one.
    """
    if _NEGATION.search(text):
        return None
    folded = text.strip().casefold()
    stems = set(stem_tokens(text)) - _COURSE_REPLY_FILLERS
    matches = [
        course
        for course in courses
        if folded in (course["id"].casefold(), course["title"].casefold())
        or (stems and stems <= set(stem_tokens(course["title"])))
    ]
    return matches[0] if len(matches) == 1 else None


def _past_or_participle(word: str) -> bool:
    """«подготовил», «создан», «подготовленный»: a form of a verb that asks for nothing."""
    word = word.lower()
    return word.endswith(_NOT_A_REQUEST_ENDINGS) or "нн" in word


_SIDE_FILLERS = _COURSE_REPLY_FILLERS | frozenset(stem_tokens("требование формат файл"))
_SIDE_WORDS = {"перв": 0, "1": 0, "втор": 1, "2": 1}


def match_side(text: str, formats: Sequence[Collection[str]]) -> int | None:
    """The side (0 or 1) a reply to the conflict question chooses, if it only chooses one.

    `formats` are the file formats each side names; a format word chooses the side it belongs
    to only when the other side does not name it. Negation and any other word give None.
    """
    if _NEGATION.search(text):
        return None
    stems = set(stem_tokens(text)) - _SIDE_FILLERS
    sides: set[int] = set()
    for stem in stems:
        if stem in _SIDE_WORDS:
            sides.add(_SIDE_WORDS[stem])
        elif stem in FORMAT_NAMES:
            owners = [side for side, named in enumerate(formats) if stem in named]
            if len(owners) != 1:
                return None
            sides.add(owners[0])
        else:
            return None
    return sides.pop() if len(sides) == 1 else None


def _is_creation_request(word: str, following: str, helped: bool) -> bool:
    verb = _CREATION_IMPERATIVE.fullmatch(word) or (helped and _CREATION_INFINITIVE.fullmatch(word))
    # «Сделай срок …» sets a deadline.
    return bool(verb) and not following.startswith(("срок", "дедлайн"))


def asks_to_create(text: str) -> bool:
    """Whether the message itself asks to make something (spec 3.5)."""
    words = _WORD.findall(text.lower().replace("ё", "е"))
    helped = not _REQUEST_HELPERS.isdisjoint(words)
    return any(
        _is_creation_request(
            word, words[index + 1] if index + 1 < len(words) else "", helped or index == 0
        )
        for index, word in enumerate(words)
    )


def asks_to_add(text: str) -> bool:
    """Whether the message asks to add something to the draft: it picks the way of editing."""
    return any(word.startswith(_ADDITION_CUES) for word in _WORD.findall(text.lower()))


# What the chat answers whatever the planner put in `search` (the materials have nothing on
# it): a piece of writing to compose, live data, the assistant itself.
_COMPOSING_VERB = re.compile(r"(?:напиши|сочини|придумай|расскажи)(?:те)?")
_COMPOSING_INFINITIVE = re.compile(r"(?:написа|сочини|придума|рассказа)ть")
_COMPOSITION = (
    "стих",
    "стиш",
    "четверостиш",
    "поэм",
    "шутк",
    "шуточ",
    "анекдот",
    "загадк",
    "песн",
    "песен",
    "сказк",
    "рэп",
    "частушк",
    "хайку",
    "лимерик",
)
_ODE = frozenset("ода оду оды оде одой".split())
# Words before the piece itself in «А можно стих про JOIN?», «Стих, пожалуйста».
_ASK_FILLERS = frozenset("а ну и еще пожалуйста давай давайте можно мне нам теперь".split())
# Live data. These nouns mean nothing else: weather, quotes, traffic, the exchange, crypto.
_LIVE_ONLY = re.compile(r"погод|котировк|пробк|бирж|биткоин|криптовалют|крипт(?:[аеуы]|ой|ою)$")
# These also name a course topic («средняя температура», «прогноз продаж», «новости по
# практике»): live only with a current-value ask.
_LIVE_TOPICS = re.compile(r"температур|прогноз|новост|акци[яийюе]")
_CURRENT_WORDS = frozenset("сейчас сегодня завтра нового свежие свежих последние".split())
_CURRENT_PHRASE = re.compile(
    r"(?i:на\s+выходных|на\s+этой\s+неделе|сколько\s+стоит)"
    r"|(?i:как(?:ая|ой|ие|ое))\b.*\bв\s+[А-ЯЁ]"  # «какая температура в Якутске?»
)
_CURRENCIES = ("валют", "доллар", "евро", "рубл", "юан", "биткоин")
# A word of a calculation or of the course makes the message a course question.
_COURSE_WORK = re.compile(
    r"посчита|вычисл|построи|найти|средн|сумм|sql|запрос|таблиц|данн|практик|задани|лекци|join"
)
# «Шутки шутками, а …» is an idiom, not a request for a joke.
_JOKING_ASIDE = re.compile(r"шутк[аи]\s+шутк(?:ой|ами)")
_CAPABILITIES = re.compile(
    r"(?:(?:привет|здравствуй(?:те)?|добрый день|а|и|так|скажи(?:те)?|подскажи(?:те)?"
    r"|расскажи(?:те)?|напомни(?:те)?)\s+)*"
    r"(?:(?:что|чем)\s+(?:ты\s+|вы\s+)?(?:вообще\s+)?(?:умеешь|умеете|можешь|можете)"
    r"(?:\s+(?:делать|сделать|помочь))?(?:\s+(?:мне|вообще|еще))?"
    r"|какие\s+у\s+(?:тебя|вас)\s+(?:есть\s+)?(?:возможности|функции|умения|навыки)"
    r"|(?:твои|ваши)\s+(?:возможности|функции|умения)"
    r"|помощь|справка|help)"
)
# A greeting, thanks or goodbye and nothing else: the chat's answer to it is not labelled.
_SOCIAL_WORDS = frozenset(
    """привет приветик приветствую здравствуй здравствуйте здрасте здрасьте дарова здарова
    здорово хай хелло hello hi hey салют добрый доброе доброй день утро утра вечер вечера
    ночи спасибо спасибочки спс благодарю пасиб сенкс thanks thank you пока до свидания
    встречи увидимся ок окей ok хорошо понятно ясно отлично супер класс круто как дела ты вы
    поживаешь поживаете а и ну все большое огромное тебе вам очень""".split()
)


def _words(text: str) -> list[str]:
    return _WORD.findall(text.lower().replace("ё", "е"))


def _composition(word: str) -> bool:
    return word.startswith(_COMPOSITION) or word in _ODE


def asks_for_composition(text: str) -> bool:
    """«Напиши стих», «можешь сочинить загадку?», «стих про JOIN, пожалуйста», «расскажи
    историю»: writing for the chat to do."""
    words = _words(_JOKING_ASIDE.sub(" ", text.lower().replace("ё", "е")))
    helped = not _REQUEST_HELPERS.isdisjoint(words)
    composing = any(
        _COMPOSING_VERB.fullmatch(word) or (helped and _COMPOSING_INFINITIVE.fullmatch(word))
        for word in words
    )
    if composing and any(_composition(word) for word in words):
        return True
    # The piece named first, with no verb: «Стих про LEFT JOIN, пожалуйста».
    first = next((word for word in words if word not in _ASK_FILLERS), "")
    if first and _composition(first):
        return True
    story = any(word.startswith("истори") for word in words)
    return story and not {"расскажи", "расскажите"}.isdisjoint(words)


def asks_live_data(text: str) -> bool:
    """Weather, quotes, traffic, the exchange, crypto, or the temperature, a forecast, news,
    stocks or an exchange rate asked for now («какая температура в Якутске?», «курс доллара»),
    or the world today: data no one has without internet. A word of a calculation or of the
    course («средняя температура», «новости по практике 4») makes it a course question."""
    words = _words(text)
    currency = any(word.startswith(_CURRENCIES) for word in words)
    rate = currency and any(word.startswith("курс") for word in words)
    course = any(word.startswith("курс") for word in words) and not currency
    if course or any(_COURSE_WORK.match(word) for word in words):
        return False
    if rate or any(_LIVE_ONLY.match(word) for word in words):
        return True
    current = not _CURRENT_WORDS.isdisjoint(words) or _CURRENT_PHRASE.search(text) is not None
    if current and any(_LIVE_TOPICS.match(word) for word in words):
        return True
    return "мире" in words and not {"сегодня", "нового", "происходит"}.isdisjoint(words)


def asks_capabilities(text: str) -> bool:
    """«Что ты умеешь?» and nothing else."""
    return _CAPABILITIES.fullmatch(" ".join(_words(text))) is not None


def is_greeting_or_thanks(text: str) -> bool:
    words = _words(text)
    return bool(words) and _SOCIAL_WORDS.issuperset(words)


# «Привет! Как настроение?», «Здравствуйте, коллега!»: a short message opened by a greeting or
# thanks. The chat's short answer to it, unmarked, is not labelled.
_GREETING_WORDS = frozenset("дарова хай салют благодарю".split())
_GREETING_STARTS = ("привет", "здравствуй", "добр", "спасиб")
_GREETING_LIMIT = 8
# A question on a topic after the greeting makes it no greeting: «Привет, что такое индекс?».
_TOPIC_QUESTION = re.compile(
    r"что\s+так(?:ое|ая|ой|ие)|объясн|почему|зачем|как\s+работа|в\s+ч[её]м\s+разниц"
    r"|чем\s+отлича|расскажи(?:те)?\s+(?:про|об?)(?!\w)",
    re.IGNORECASE,
)


def opens_with_greeting(text: str) -> bool:
    words = _words(text)
    if not words or len(words) > _GREETING_LIMIT or _TOPIC_QUESTION.search(text):
        return False
    return words[0] in _GREETING_WORDS or words[0].startswith(_GREETING_STARTS)


def _quoted(text: str, start: int) -> tuple[str, int] | None:
    """The text inside a pair of quotes opening at `start`, and the index after the closing one."""
    close = _QUOTE_PAIRS.get(text[start : start + 1])
    end = -1 if close is None else text.find(close, start + 1)
    return None if end == -1 else (text[start + 1 : end], end + 1)


def _without_command(text: str) -> str:
    """`text` cut before a new command; after a bare comma a participle is not one
    («на Б, подготовленный текст»)."""
    for tail in _COMMAND_TAIL.finditer(text):
        bare_comma = tail[0].lstrip().startswith(",") and tail["linked"] is None
        if not (bare_comma and _past_or_participle(tail["verb"])):
            return text[: tail.start()]
    return text


def replacement_request(text: str) -> tuple[str, str] | None:
    """(old, new) of a request «замени X на Y» in the teacher's own words, if there is one."""
    verb = _REPLACE_VERB.search(text)
    if verb is None:
        return None
    quoted = _quoted(text, verb.end())
    if quoted is not None:
        old, after = quoted
        na = _NA.match(text, after)  # a quoted `old` must be followed by «на» right away
    else:
        na = _NA.search(text, verb.end())  # the shortest text before the first «на»
        old = "" if na is None else text[verb.end() : na.start()]
    if na is None:
        return None
    quoted = _quoted(text, na.end())
    if quoted is not None:
        new = quoted[0]
    else:
        rest = text[na.end() :]
        end = _SENTENCE_END.search(rest)
        new = _without_command(rest if end is None else rest[: end.start()])
    old, new = old.strip(), new.strip()
    return (old, new) if old and new else None
