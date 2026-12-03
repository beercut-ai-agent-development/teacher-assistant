from datetime import UTC, date, datetime

import pytest

from app.agent import render
from app.agent.tools import ToolResult
from app.clock import TZ
from app.drafts import DraftKind
from app.sources.materials import Section, SourceRef

TODAY = date(2026, 12, 2)
DEADLINE = datetime(2026, 12, 6, 18, 0, tzinfo=TZ)

LESSON_DB = {
    "id": "lesson-1",
    "date": "02.12.2026",
    "time": "09:00–10:30",
    "course_id": "db",
    "course": "Базы данных",
    "group": "ИС-21",
    "kind": "практика",
    "topic": "SQL JOIN",
    "room": "А-305",
    "duration_minutes": 90,
}
LESSON_DA = {
    **LESSON_DB,
    "id": "lesson-2",
    "time": "11:00–12:30",
    "course_id": "da",
    "course": "Анализ данных",
    "group": "ПИ-22",
    "room": "Б-204",
}


def test_schedule_block_for_today():
    assert render.schedule_block("today", [LESSON_DB, LESSON_DA], today=TODAY) == (
        "Занятия на сегодня (02.12.2026):\n"
        "- 02.12.2026, 09:00–10:30 — Базы данных, практика, группа ИС-21, аудитория А-305."
        " Тема: SQL JOIN.\n"
        "- 02.12.2026, 11:00–12:30 — Анализ данных, практика, группа ПИ-22, аудитория Б-204."
        " Тема: SQL JOIN."
    )


@pytest.mark.parametrize(
    ("period", "scope", "header"),
    [
        ("tomorrow", {}, "Занятия на завтра (03.12.2026):"),
        ("week", {}, "Занятия на ближайшие 7 дней:"),
        ("next", {}, "Ближайшее занятие:"),
        (
            "today",
            {"course_title": "Базы данных"},
            "Занятия на сегодня (02.12.2026), курс «Базы данных»:",
        ),
        ("today", {"group": "ИС-21"}, "Занятия на сегодня (02.12.2026), группа ИС-21:"),
        (
            "today",
            {"course_title": "Базы данных", "group": "ИС-21"},
            "Занятия на сегодня (02.12.2026), курс «Базы данных», группа ИС-21:",
        ),
    ],
)
def test_schedule_headers_and_scope(period, scope, header):
    block = render.schedule_block(period, [LESSON_DB], today=TODAY, **scope)
    assert block == f"{header}\n{render.lesson_line(LESSON_DB)}"


@pytest.mark.parametrize(
    ("period", "scope", "text"),
    [
        ("today", {}, "На сегодня (02.12.2026) занятий в расписании нет."),
        ("tomorrow", {}, "На завтра (03.12.2026) занятий в расписании нет."),
        ("week", {}, "На ближайшие 7 дней занятий в расписании нет."),
        ("next", {}, "Ближайших занятий в расписании нет."),
        (
            "tomorrow",
            {"group": "ИС-21"},
            "На завтра (03.12.2026) занятий в расписании нет, группа ИС-21.",
        ),
        (
            "next",
            {"course_title": "Базы данных", "group": "ИС-21"},
            "Ближайших занятий в расписании нет, курс «Базы данных», группа ИС-21.",
        ),
    ],
)
def test_schedule_empty_texts(period, scope, text):
    assert render.schedule_empty(period, today=TODAY, **scope) == text


def test_clarify_course():
    courses = [{"id": "da", "title": "Анализ данных"}, {"id": "db", "title": "Базы данных"}]
    assert render.clarify_course(courses) == (
        "Запрос подходит к нескольким курсам: «Анализ данных», «Базы данных»."
        " Назовите курс, и я продолжу."
    )


def test_materials_empty():
    assert render.materials_empty("оконные функции", "Базы данных") == (
        "В материалах курса «Базы данных» по запросу «оконные функции» ничего не найдено."
        " Уточните тему или курс."
    )
    assert render.materials_empty("оконные функции", None) == (
        "В материалах курсов по запросу «оконные функции» ничего не найдено."
        " Уточните тему или курс."
    )


def test_texts_of_answers_beyond_the_materials():
    assert render.not_in_materials("Базы данных") == (
        "В материалах курса «Базы данных» об этом ничего нет."
    )
    assert render.not_in_materials(None) == "В материалах ваших курсов об этом ничего нет."
    assert render.GENERAL_KNOWLEDGE == (
        "Это общие знания и мои предложения, не из материалов курса — проверьте перед занятием."
    )
    assert render.PARTLY_GENERAL == (
        "Часть ответа без ссылок на источники — общие знания, не из материалов курса:"
        " проверьте её перед занятием."
    )
    assert render.ADD_MATERIALS_HINT == (
        "Добавьте материал по этой теме в разделе «Материалы» — тогда я отвечу по нему"
        " со ссылкой на источник."
    )
    assert render.SUGGESTED_WORDING == (
        "Формулировки предложены мной по материалам курса — проверьте их перед занятием."
    )


def test_texts_the_chat_gets_from_the_server():
    assert render.CAPABILITIES == (
        "Вот что я умею:\n"
        "- показать расписание занятий;\n"
        "- найти ответ в материалах курса со ссылкой на раздел;\n"
        "- подготовить план занятия, домашнее задание или объявление как черновик;\n"
        "- сделать слайды по теме занятия;\n"
        "- проверить присланную работу студента по критериям задания;\n"
        "- подготовить публикацию: студенты увидят её только после вашего подтверждения.\n"
        "Можно и просто поговорить или спросить что-то из общих знаний — такой ответ я помечу."
    )
    assert render.DATE_GUARD_CHAT == (
        "В ответе модели была дата, которой нет ни в ваших сообщениях, ни в материалах,"
        " поэтому я его не показываю. Повторите вопрос."
    )
    assert render.GENERAL_UNAVAILABLE == (
        "Модель сейчас недоступна ({code}), поэтому ответа из общих знаний нет."
        " Повторите вопрос чуть позже."
    )
    assert render.RETELLING_EMPTY_NOTE == (  # round 2, item 3
        "Пересказа по разделам не получилось, поэтому показываю найденные разделы."
    )


def test_course_notes_of_a_turn_that_did_not_ask():
    assert render.course_kept("Базы данных") == (
        "Беру курс «Базы данных», о котором шла речь. Если нужен другой, назовите его."
    )
    assert render.course_taken("Базы данных") == (
        "Тема есть в нескольких курсах, беру материалы курса «Базы данных»."
        " Если нужен другой, назовите его."
    )


def test_sources_block():
    ref = SourceRef(
        anchor="da/praktikum#tema-4-sql-join",
        title="Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN",
    )
    assert render.sources_block([(2, ref)]) == (
        "Источники:\n[2] Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN"
    )


def test_sections_fallback_shows_three_trimmed_sections():
    sections = [
        Section(
            anchor=f"db/doc#s{i}",
            course_id="db",
            document_slug="doc",
            document_title="Документ",
            section_title=f"Раздел {i}",
            text=str(i) * 600,
        )
        for i in range(1, 6)
    ]
    text = render.sections_fallback("Заметка.", sections)
    assert text == "\n\n".join(
        ["Заметка."] + [f"[{i}] Документ — Раздел {i}\n{str(i) * 400}" for i in range(1, 4)]
    )


def test_draft_saved_text():
    saved = dict(
        kind=DraftKind.ASSIGNMENT,
        version=1,
        course_title="Базы данных",
        title="Практика 4. Соединения таблиц (JOIN)",
        body="Условие\n…",
    )
    assert render.draft_saved(**saved, group="ИС-21", deadline=DEADLINE) == (
        "Черновик сохранён: задание, версия 1. Курс «Базы данных», группа ИС-21.\n"
        "Заголовок: Практика 4. Соединения таблиц (JOIN)\n"
        "Срок сдачи: 06.12.2026 18:00.\n"
        "\n"
        "Условие\n…"
    )
    no_group = render.draft_saved(**saved, group=None, deadline=DEADLINE)
    assert no_group.splitlines()[0] == (
        "Черновик сохранён: задание, версия 1. Курс «Базы данных», группа не указана."
    )
    no_deadline = render.draft_saved(**saved, group="ИС-21", deadline=None)
    assert "Срок сдачи:" not in no_deadline
    assert no_deadline.endswith("Заголовок: Практика 4. Соединения таблиц (JOIN)\n\nУсловие\n…")


@pytest.mark.parametrize(
    ("kind", "name"),
    [
        (DraftKind.LESSON_PLAN, "план занятия"),
        (DraftKind.ANNOUNCEMENT, "объявление"),
        (DraftKind.FEEDBACK, "отзыв"),
    ],
)
def test_draft_kind_names(kind, name):
    text = render.draft_updated(kind=kind, version=3, body=None, deadline=None)
    assert text == f"Черновик обновлён: {name}, версия 3."


def test_draft_updated_text():
    head = "Черновик обновлён: задание, версия 2."
    kind = DraftKind.ASSIGNMENT
    assert render.draft_updated(kind=kind, version=2, body=None, deadline=None) == head
    assert render.draft_updated(kind=kind, version=2, body=None, deadline=DEADLINE) == (
        f"{head}\nСрок сдачи: 06.12.2026 18:00."
    )
    assert render.draft_updated(kind=kind, version=2, body="Текст", deadline=None) == (
        f"{head}\n\nТекст"
    )
    assert render.draft_updated(kind=kind, version=2, body="Текст", deadline=DEADLINE) == (
        f"{head}\nСрок сдачи: 06.12.2026 18:00.\n\nТекст"
    )


def test_deadline_is_printed_in_local_time():
    utc = datetime(2026, 12, 6, 0, 0, tzinfo=UTC)  # 09:00 in Asia/Yakutsk
    text = render.draft_updated(kind=DraftKind.ASSIGNMENT, version=2, body=None, deadline=utc)
    assert text.endswith("Срок сдачи: 06.12.2026 09:00.")


def test_unknown_course_and_group_texts():
    assert render.unknown_course_text([{"id": "db", "title": "Базы данных"}]) == (
        "Курс не найден. Доступные курсы: «Базы данных»."
    )
    assert render.unknown_group_text(["ИС-21"]) == "Группа не найдена. Доступные группы: ИС-21."


@pytest.mark.parametrize(
    ("result", "text"),
    [
        (
            ToolResult(
                status="invalid",
                detail_code="unknown_course",
                data={
                    "courses": [
                        {"id": "da", "title": "Анализ данных"},
                        {"id": "db", "title": "Базы данных"},
                    ]
                },
            ),
            "Курс не найден. Доступные курсы: «Анализ данных», «Базы данных».",
        ),
        (
            ToolResult(
                status="invalid", detail_code="unknown_group", data={"groups": ["ИС-21", "ПИ-22"]}
            ),
            "Группа не найдена. Доступные группы: ИС-21, ПИ-22.",
        ),
        (ToolResult(status="invalid", detail_code="draft_required"), render.NO_DRAFT),
        (
            ToolResult(status="denied", detail_code="publish_intent_required"),
            "Публикация готовится только по вашей прямой просьбе. Ничего не опубликовано.",
        ),
        (
            ToolResult(status="invalid", detail_code="not_publishable"),
            "Этот вид черновика не публикуется. Публикуются задания и объявления.",
        ),
        (
            ToolResult(status="invalid", detail_code="group_required"),
            "Для публикации нужна группа. Назовите группу.",
        ),
        (
            ToolResult(status="invalid", detail_code="deadline_required"),
            "Для публикации задания нужен срок сдачи. Назовите срок, например: 06.12.2026 18:00.",
        ),
        (
            ToolResult(status="invalid", detail_code="deadline_in_past"),
            "Срок сдачи уже прошёл. Назовите новый срок.",
        ),
        (
            ToolResult(
                status="invalid",
                detail_code="already_published",
                data={"publication_id": "pub_1"},
            ),
            "Эта версия уже опубликована. Запись pub_1.",
        ),
        (
            ToolResult(status="invalid", detail_code="bad_deadline"),
            "Не удалось разобрать срок. Укажите его в виде 06.12.2026 18:00.",
        ),
        (
            ToolResult(status="unavailable", detail_code="schedule_unavailable"),
            render.SCHEDULE_UNAVAILABLE,
        ),
        (
            ToolResult(status="unavailable", detail_code="materials_unavailable"),
            render.MATERIALS_UNAVAILABLE,
        ),
        (
            ToolResult(status="denied", detail_code="course_forbidden"),
            "Нет прав на это действие (course_forbidden).",
        ),
        (
            ToolResult(status="error", detail_code="internal_error"),
            "Не удалось выполнить действие (internal_error).",
        ),
    ],
)
def test_tool_problem_texts(result, text):
    assert render.tool_problem(result) == text


def test_constants_of_the_table():
    assert render.SCHEDULE_UNAVAILABLE == "Расписание сейчас недоступно. Повторите запрос позже."
    assert render.MATERIALS_UNAVAILABLE == (
        "Материалы курсов сейчас недоступны. Повторите запрос позже."
    )
    assert render.DEADLINE_ABSENT == (
        "В найденных материалах срок сдачи не указан."
        " Если назовёте срок, я добавлю его в черновик задания."
    )
    assert render.DEADLINE_MISSING == "Срок сдачи не задан. Назовите его до публикации."
    assert render.NO_DRAFT == (
        "Текущего черновика нет. Попросите подготовить задание или объявление,"
        " и я сохраню черновик."
    )
    assert render.LESSON_NOT_FOUND == (
        "В расписании не найдено занятие для плана. Назовите группу или курс."
    )
    assert render.LESSON_TOO_SHORT == (
        "Занятие короче 30 минут, план по этапам для него не составляется."
    )
    assert render.LLM_FALLBACK_NOTE.format(code="timeout") == (
        "Модель сейчас недоступна (timeout), поэтому показываю найденные разделы без пересказа."
    )
    assert render.DATE_GUARD_NOTE == (
        "В ответе модели была дата, которой нет в материалах,"
        " поэтому показываю найденные разделы без пересказа."
    )
    assert render.DATE_GUARD_DRAFT.format(dates="06.12.2026, 07.12.2026") == (
        "Модель добавила дату, которой нет в ваших сообщениях и материалах"
        " (06.12.2026, 07.12.2026). Черновик не изменён. Назовите дату явно и повторите запрос."
    )
    assert render.SUGGESTIONS_SKIPPED.format(code="timeout") == (
        "Модель сейчас недоступна (timeout), поэтому задание сохранено без предложений."
    )
    assert render.EDIT_NOT_FOUND == (
        "Не удалось найти в черновике место для правки."
        " Назовите строку точнее или измените черновик вручную."
    )
    assert render.SUGGESTIONS_SKIPPED_DATES == (
        "Модель добавила в предложения дату, которой нет в материалах,"
        " поэтому задание сохранено без предложений."
    )


def test_tool_problem_without_data_lists_nothing():
    assert render.tool_problem(ToolResult(status="invalid", detail_code="unknown_group")) == (
        "Группа не найдена. Доступные группы: ."
    )
    assert render.tool_problem(ToolResult(status="invalid", detail_code="unknown_course")) == (
        "Курс не найден. Доступные курсы: ."
    )


def test_format_conflict_text():
    def section(slug, document, title, text):
        return Section(
            anchor=f"db/{slug}#x",
            course_id="db",
            document_slug=slug,
            document_title=document,
            section_title=title,
            text=text,
        )

    first = section(
        "praktika-4",
        "Практика 4. Соединения таблиц (JOIN)",
        "Формат сдачи",
        "Один SQL-файл `practice4.sql` с двумя запросами. Пояснение оформляется комментарием.",
    )
    second = section(
        "dop",
        "Дополнение к практике 4",
        "Формат сдачи",
        "Сдайте практику 4 одним PDF-файлом `practice4.pdf`. Принимается только PDF.",
    )
    assert render.format_conflict(first, second) == (
        "В материалах курса два разных требования к формату сдачи:\n"
        "[1] Практика 4. Соединения таблиц (JOIN) — Формат сдачи:"
        " Один SQL-файл practice4.sql с двумя запросами.\n"
        "[2] Дополнение к практике 4 — Формат сдачи:"
        " Сдайте практику 4 одним PDF-файлом practice4.pdf.\n"
        "Какое считать действующим? Ответьте «первое» или «второе», и я продолжу."
    )


def test_chosen_requirement_text():
    assert render.chosen_requirement("Дополнение к практике 4 — Формат сдачи") == (
        "Действующим вы назвали требование: Дополнение к практике 4 — Формат сдачи."
    )


def test_deadline_notices_hold_only_tool_codes():
    assert set(render.DEADLINE_NOTICES) == {"deadline_time_defaulted", "deadline_ignored"}
    assert render.DEADLINE_EARLIER == (
        "Срок назван в прошлом сообщении. Повторите его в этом сообщении, и я сохраню его."
    )
