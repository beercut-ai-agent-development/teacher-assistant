"""Teacher-facing texts the server writes from templates: schedule, clarifications, failures,
draft notices and source lists.

Pure functions: no database access and no model calls.
"""

from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Any

from app.agent.drafting import first_sentence, nothing_on
from app.agent.drafting import where as where
from app.agent.tools import ToolResult
from app.clock import TZ
from app.drafts import DraftKind
from app.sources.materials import Section, SectionHit, SourceRef

# Appended by the server, so the teacher sees what happened to a deadline.
DEADLINE_NOTICES = {
    "deadline_time_defaulted": "Время срока в вашем сообщении не найдено, поэтому поставлено "
    "23:59. Проверьте срок.",
    "deadline_ignored": "Срок не найден в ваших сообщениях и источниках, поэтому не сохранён. "
    "Укажите его явно, например: 06.12.2026 18:00.",
}
# The turn's own notice: the plan's deadline is named only in an earlier teacher message.
DEADLINE_EARLIER = (
    "Срок назван в прошлом сообщении. Повторите его в этом сообщении, и я сохраню его."
)
FALLBACK_SECTIONS = 3  # sections shown without the model's retelling
OFFLINE_NOTE = (
    "Модель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания"
    " и материалов, связный текст — заготовка."
)

SCHEDULE_UNAVAILABLE = "Расписание сейчас недоступно. Повторите запрос позже."
MATERIALS_UNAVAILABLE = "Материалы курсов сейчас недоступны. Повторите запрос позже."
DEADLINE_ABSENT = (
    "В найденных материалах срок сдачи не указан."
    " Если назовёте срок, я добавлю его в черновик задания."
)
DEADLINE_MISSING = "Срок сдачи не задан. Назовите его до публикации."
NO_DRAFT = (
    "Текущего черновика нет. Попросите подготовить задание или объявление, и я сохраню черновик."
)
LESSON_NOT_FOUND = "В расписании не найдено занятие для плана. Назовите группу или курс."
LESSON_TOO_SHORT = "Занятие короче 30 минут, план по этапам для него не составляется."
LLM_FALLBACK_NOTE = (
    "Модель сейчас недоступна ({code}), поэтому показываю найденные разделы без пересказа."
)
DATE_GUARD_NOTE = (
    "В ответе модели была дата, которой нет в материалах,"
    " поэтому показываю найденные разделы без пересказа."
)
DATE_GUARD_DRAFT = (
    "Модель добавила дату, которой нет в ваших сообщениях и материалах ({dates})."
    " Черновик не изменён. Назовите дату явно и повторите запрос."
)
DATE_GUARD_DECK = (
    "Модель добавила дату, которой нет в ваших сообщениях ({dates}). Презентация не создана."
    " Назовите дату явно и повторите запрос."
)
DECK_BAD_FORMAT = (
    "Модель ответила не в том формате, презентацию собрать не удалось — повторите запрос."
)
SUGGESTIONS_SKIPPED = (
    "Модель сейчас недоступна ({code}), поэтому задание сохранено без предложений."
)
REVIEW_RELEASED = "Работа осталась в разделе «Работы»: прикрепите её снова, когда назовёте задание."
EDIT_NEEDS_MODEL = (
    "Эту правку без модели не применить, черновик не изменён. Напишите «Замени … на …»"
    " или «Добавь: …» с готовым текстом либо повторите просьбу, когда модель будет доступна."
)
ANNOUNCEMENT_NEEDS_TEXT = (
    "Что объявить? Без модели я беру текст объявления после двоеточия, например:"
    " «Объявление для ИС-21: практика пройдёт в аудитории А-101». Черновик не создан."
)
EDIT_NOT_FOUND = (
    "Не удалось найти в черновике место для правки"
    ". Назовите строку точнее или измените черновик вручную."
)
NOT_PUBLISHABLE = "Этот вид черновика не публикуется. Публикуются задания и объявления."
SUGGESTIONS_SKIPPED_DATES = (
    "Модель добавила в предложения дату, которой нет в материалах,"
    " поэтому задание сохранено без предложений."
)
REVIEW_NEEDS_ASSIGNMENT = (
    "Не нашёл в материалах задание и критерии для этой работы."
    " Назовите практику или курс, и я проверю её."
)
REVIEW_NO_SCALE = (
    "В разделе с критериями не найдена шкала с баллами. Добавьте шкалу в материалы или назовите её."
)
REVIEW_NOT_SQL = "Не удалось разобрать работу как SQL. Проверьте файл и отправьте его ещё раз."
REVIEW_COMMENT_SKIPPED = (
    "Модель сейчас недоступна ({code}), поэтому отзыв сохранён без комментария."
)
SLIDES_POINTS_REJECTED = (
    "Модель указала в тезисах баллы, поэтому такие тезисы на слайд «Объяснение» не попали."
)
REVIEW_COMMENT_REJECTED = (
    "Комментарий модели содержал оценку или дату, поэтому отзыв сохранён без него."
)
DECK_TOPIC_NEEDED = (
    "Назовите тему презентации, например: «Сделай презентацию про индексы в PostgreSQL»,"
    " или занятие, к которому она нужна."
)
DECK_POINTS_REJECTED = (
    "Модель указала в тексте презентации баллы, поэтому такие строки на слайды не попали."
)
LESSON_PLAN_DAY_MISSING = "План занятия не создан: назовите день, когда в расписании есть занятие."

KIND_NAMES = {
    DraftKind.LESSON_PLAN: "план занятия",
    DraftKind.ASSIGNMENT: "задание",
    DraftKind.ANNOUNCEMENT: "объявление",
    DraftKind.FEEDBACK: "отзыв",
}

_TOOL_PROBLEMS = {
    "draft_required": NO_DRAFT,
    "publish_intent_required": (
        "Публикация готовится только по вашей прямой просьбе. Ничего не опубликовано."
    ),
    "not_publishable": NOT_PUBLISHABLE,
    "group_required": "Для публикации нужна группа. Назовите группу.",
    "deadline_required": (
        "Для публикации задания нужен срок сдачи. Назовите срок, например: 06.12.2026 18:00."
    ),
    "deadline_in_past": "Срок сдачи уже прошёл. Назовите новый срок.",
    "bad_deadline": "Не удалось разобрать срок. Укажите его в виде 06.12.2026 18:00.",
    "schedule_unavailable": SCHEDULE_UNAVAILABLE,
    "materials_unavailable": MATERIALS_UNAVAILABLE,
}


def _day(value: date) -> str:
    return value.strftime("%d.%m.%Y")


def _deadline(value: datetime) -> str:
    return value.astimezone(TZ).strftime("%d.%m.%Y %H:%M")


def _quoted(titles: Sequence[str]) -> str:
    return ", ".join(f"«{title}»" for title in titles)


def _scope(course_title: str | None, group: str | None) -> str:
    parts = []
    if course_title:
        parts.append(f"курс «{course_title}»")
    if group:
        parts.append(f"группа {group}")
    return "".join(f", {part}" for part in parts)


def lesson_line(lesson: dict[str, Any]) -> str:
    return (
        f"- {lesson['date']}, {lesson['time']} — {lesson['course']}, {lesson['kind']},"
        f" группа {lesson['group']}, аудитория {lesson['room']}. Тема: {lesson['topic']}."
    )


def schedule_block(
    period: str,
    lessons: Sequence[dict[str, Any]],
    *,
    today: date,
    course_title: str | None = None,
    group: str | None = None,
) -> str:
    scope = _scope(course_title, group)
    headers = {
        "today": f"Занятия на сегодня ({_day(today)}){scope}:",
        "tomorrow": f"Занятия на завтра ({_day(today + timedelta(days=1))}){scope}:",
        "week": f"Занятия на ближайшие 7 дней{scope}:",
        "next": f"Ближайшее занятие{scope}:",
    }
    return "\n".join([headers[period], *(lesson_line(lesson) for lesson in lessons)])


def schedule_empty(
    period: str, *, today: date, course_title: str | None = None, group: str | None = None
) -> str:
    scope = _scope(course_title, group)
    texts = {
        "today": f"На сегодня ({_day(today)}) занятий в расписании нет{scope}.",
        "tomorrow": (
            f"На завтра ({_day(today + timedelta(days=1))}) занятий в расписании нет{scope}."
        ),
        "week": f"На ближайшие 7 дней занятий в расписании нет{scope}.",
        "next": f"Ближайших занятий в расписании нет{scope}.",
    }
    return texts[period]


def clarify_course(courses: Sequence[dict[str, str]]) -> str:
    titles = _quoted([course["title"] for course in courses])
    return f"Запрос подходит к нескольким курсам: {titles}. Назовите курс, и я продолжу."


def materials_empty(query: str, course_title: str | None) -> str:
    where = f"курса «{course_title}»" if course_title else "курсов"
    return f"В материалах {where} по запросу «{query}» ничего не найдено. Уточните тему или курс."


def sources_block(numbered: Sequence[tuple[int, SourceRef]]) -> str:
    return "\n".join(["Источники:", *(f"[{n}] {ref.title}" for n, ref in numbered)])


def sections_fallback(
    note: str,
    sections: Sequence[SectionHit | Section],
    *,
    limit: int = FALLBACK_SECTIONS,
    text_limit: int = 400,
) -> str:
    entries = [
        f"[{n}] {section.ref().title}\n{section.text[:text_limit]}"
        for n, section in enumerate(sections[:limit], start=1)
    ]
    return "\n\n".join([note, *entries])


def _deadline_line(deadline: datetime | None) -> list[str]:
    return [f"Срок сдачи: {_deadline(deadline)}."] if deadline is not None else []


def draft_saved(
    *,
    kind: DraftKind,
    version: int,
    course_title: str,
    group: str | None,
    title: str,
    body: str,
    deadline: datetime | None,
) -> str:
    group_text = f"группа {group}" if group else "группа не указана"
    head = [
        f"Черновик сохранён: {KIND_NAMES[kind]}, версия {version}."
        f" Курс «{course_title}», {group_text}.",
        f"Заголовок: {title}",
        *_deadline_line(deadline),
    ]
    return "\n".join(head) + f"\n\n{body}"


def draft_updated(
    *, kind: DraftKind, version: int, body: str | None, deadline: datetime | None
) -> str:
    head = [f"Черновик обновлён: {KIND_NAMES[kind]}, версия {version}.", *_deadline_line(deadline)]
    text = "\n".join(head)
    return f"{text}\n\n{body}" if body is not None else text


def slides_ready(name: str, count: int) -> str:
    return (
        f"Презентация готова: {name}, слайдов: {count}."
        " Скачайте её кнопкой под ответом или в разделе «Файлы»."
    )


def deck_suggested(searched: str, about: str) -> str:
    """The reply to a deck the model wrote: `searched` (`where`) has nothing `about` the topic,
    which is quoted as the teacher named it («по нормализации»)."""
    return (
        f"{nothing_on(searched, about)}, поэтому содержание презентации — предложение"
        " ассистента, а не материал курса. Проверьте его перед занятием. Чтобы презентация"
        " опиралась на ваши материалы, добавьте их в разделе «Материалы»."
    )


def deck_needs_model(searched: str, about: str) -> str:
    return (
        f"{nothing_on(searched, about)}, а без модели презентацию на такую тему не составить."
        " Повторите запрос, когда модель будет доступна, или добавьте материал по теме"
        " в разделе «Материалы»."
    )


def plan_suggested(searched: str, about: str) -> str:
    """The reply to a lesson plan whose stages the model wrote: the materials have no such topic."""
    return (
        f"{nothing_on(searched, about)}, поэтому этапы плана — предложение ассистента,"
        " а не материал курса. Проверьте план перед занятием. Чтобы план опирался на ваши"
        " материалы, добавьте их в разделе «Материалы»."
    )


def plan_needs_model(searched: str, about: str) -> str:
    return (
        f"{nothing_on(searched, about)}, а без модели этапы плана не составить, поэтому план"
        " не создан. Повторите запрос, когда модель будет доступна, или добавьте материал"
        " по теме в разделе «Материалы»."
    )


_WEEKDAYS_ACCUSATIVE = (
    "в понедельник",
    "во вторник",
    "в среду",
    "в четверг",
    "в пятницу",
    "в субботу",
    "в воскресенье",
)


def schedule_differs(lesson: dict[str, Any], kind: str, about: str) -> str:
    """The line that says the day's lesson has another topic than the one the teacher asked
    for: «По расписанию у ИС-21 в среду (02.12.2026) — SQL JOIN; презентация по агрегации, как
    вы просили.»"""
    day = datetime.strptime(lesson["date"], "%d.%m.%Y").date()
    return (
        f"По расписанию у {lesson['group']} {_WEEKDAYS_ACCUSATIVE[day.weekday()]}"
        f" ({lesson['date']}) — {lesson['topic']}; {kind} {about}, как вы просили."
    )


def slides_capped(asked: int, count: int, most: int) -> str:
    return f"Вы просили слайдов: {asked}, но больше {most} я не делаю. В презентации их {count}."


def slides_raised(asked: int, count: int) -> str:
    return (
        f"Вы просили слайдов: {asked}. В презентации их {count}: меньше не получается —"
        " титульный слайд, цели, объяснение, задание и заключительный слайд."
    )


def slides_fewer(asked: int, count: int) -> str:
    return (
        f"Вы просили слайдов: {asked}. В презентации их {count}:"
        " модель подготовила меньше слайдов с объяснением."
    )


def day_without_lessons(
    day: date,
    nearest: Sequence[dict[str, Any]],
    *,
    course_title: str | None = None,
    group: str | None = None,
) -> str:
    """The named day has no lesson: the server names the nearest ones instead of guessing."""
    head = f"На {_day(day)} занятий в расписании нет{_scope(course_title, group)}."
    if not nearest:
        return f"{head} Ближайших занятий в расписании тоже нет."
    return "\n".join([f"{head} Ближайшие занятия:", *(lesson_line(item) for item in nearest)])


def format_conflict(first: SectionHit | Section, second: SectionHit | Section) -> str:
    """The question of D5: two submission formats in the materials, the teacher chooses."""
    return "\n".join(
        [
            "В материалах курса два разных требования к формату сдачи:",
            *(
                f"[{n}] {section.ref().title}: {first_sentence(section.text)}"
                for n, section in enumerate((first, second), start=1)
            ),
            "Какое считать действующим? Ответьте «первое» или «второе», и я продолжу.",
        ]
    )


def course_selected(title: str) -> str:
    return f"Курс выбран в списке: {title}."


def chosen_requirement(title: str) -> str:
    return f"Действующим вы назвали требование: {title}."


def unknown_course_text(courses: Sequence[dict[str, str]]) -> str:
    return f"Курс не найден. Доступные курсы: {_quoted([c['title'] for c in courses])}."


def unknown_group_text(groups: Sequence[str]) -> str:
    return f"Группа не найдена. Доступные группы: {', '.join(groups)}."


def tool_problem(result: ToolResult) -> str:
    code = result.detail_code or result.status
    if code == "unknown_course":
        return unknown_course_text(result.data.get("courses", []))
    if code == "unknown_group":
        return unknown_group_text(result.data.get("groups", []))
    if code == "already_published":
        return f"Эта версия уже опубликована. Запись {result.data['publication_id']}."
    if code in _TOOL_PROBLEMS:
        return _TOOL_PROBLEMS[code]
    if result.status == "denied":
        return f"Нет прав на это действие ({code})."
    return f"Не удалось выполнить действие ({code})."
