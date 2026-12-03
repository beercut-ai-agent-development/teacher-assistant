import pytest

from app.agent import drafting
from app.agent.drafting import (
    LessonPlanFields,
    Requirements,
    insert_addition,
    numbered_lines,
    replace_line,
    replace_text,
)
from app.demo.seed import set_pdf_conflict
from app.sources.materials import Section

LESSON_1 = {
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

PRACTICE_TITLE = "Практика 4. Соединения таблиц (JOIN)"
DB_QUERY = "JOIN практика задание"


def _db_hits(deps):
    return deps.materials.search(course_ids=["db"], query=DB_QUERY, limit=5)


def _db_requirements(deps) -> Requirements:
    base = deps.materials.document_sections("db", "praktika-4")
    return drafting.find_requirements(_db_hits(deps), base)


def test_stage_durations_for_90_minutes():
    assert drafting.stage_durations(90) == [5, 20, 45, 15, 5]


def test_stage_durations_always_sum_to_the_total():
    for total in range(30, 181):
        durations = drafting.stage_durations(total)
        assert len(durations) == 5
        assert all(isinstance(d, int) and d > 0 for d in durations), total
        assert sum(durations) == total


def test_stage_durations_rejects_short_lessons():
    with pytest.raises(ValueError):
        drafting.stage_durations(29)


def test_lesson_plan_body():
    fields = LessonPlanFields(
        results="Р",
        intro="И",
        explain="О",
        practice="П",
        review="Раз",
        wrapup="Ит",
        activity="А",
    )
    assert drafting.lesson_plan_body(LESSON_1, fields) == (
        "Тема: SQL JOIN\n"
        "Занятие: 02.12.2026, 09:00–10:30, практика, группа ИС-21, аудитория А-305."
        " Длительность: 90 мин.\n"
        "\n"
        "Учебные результаты\n"
        "Р\n"
        "\n"
        "Этапы\n"
        "1. Организационный момент и цели — 5 мин. И\n"
        "2. Объяснение темы с примером — 20 мин. О\n"
        "3. Практическая работа — 45 мин. П\n"
        "4. Разбор результатов и типичных ошибок — 15 мин. Раз\n"
        "5. Итоги и домашнее задание — 5 мин. Ит\n"
        "Итого: 90 мин.\n"
        "\n"
        "Практическая активность\n"
        "А"
    )


def test_base_document_is_the_first_one_with_a_task_section(deps):
    hits = _db_hits(deps)
    assert hits[0].anchor == "db/metodichka#ocenivanie"
    loaded: list[tuple[str, str]] = []

    def load(course_id: str, slug: str) -> list[Section]:
        loaded.append((course_id, slug))
        return deps.materials.document_sections(course_id, slug)

    base = drafting.base_document(hits, load)
    assert base == deps.materials.document_sections("db", "praktika-4")
    assert len(base) == 6
    assert len(loaded) == len(set(loaded))

    da_loaded: list[tuple[str, str]] = []

    def da_load(course_id: str, slug: str) -> list[Section]:
        da_loaded.append((course_id, slug))
        return deps.materials.document_sections(course_id, slug)

    da_hits = deps.materials.search(course_ids=["da"], query="JOIN")
    assert drafting.base_document(da_hits, da_load) == []
    assert da_loaded == [("da", "praktikum")]


def test_requirements_come_from_the_practice_document(deps):
    req = _db_requirements(deps)
    assert req.document_title == PRACTICE_TITLE
    assert req.task.anchor == "db/praktika-4#zadanie"
    assert req.format.anchor == "db/praktika-4#format-sdachi"
    assert req.criteria.anchor == "db/praktika-4#kriterii-i-shkala"
    assert req.fallback is None
    assert req.sections == [req.task, req.format, req.criteria]


def test_assignment_body_quotes_the_course_requirements(deps):
    body = drafting.assignment_body(
        _db_requirements(deps), suggestions="- Проверьте клиента без заказов."
    )
    assert body.startswith("Условие\n")
    assert "Напишите два запроса" in body
    assert "practice4.sql" in body
    assert "шкала 6 + 4" in body
    lines = body.splitlines()
    for section in ("Задание", "Формат сдачи", "Критерии и шкала"):
        assert f"Источник: {PRACTICE_TITLE} — {section}" in lines
    assert body.endswith(
        "Предложения преподавателю (нет в материалах курса, проверьте перед публикацией)\n"
        "- Проверьте клиента без заказов."
    )


def _section(anchor_slug: str, title: str, text: str) -> Section:
    return Section(
        anchor=f"db/doc#{anchor_slug}",
        course_id="db",
        document_slug="doc",
        document_title="Документ",
        section_title=title,
        text=text,
    )


def test_assignment_body_says_what_the_materials_lack():
    task = _section("zadanie", "Задание", "Сделайте запрос.")
    req = drafting.find_requirements([task], [task])
    assert req.format is None and req.criteria is None
    assert req.sections == [task]
    body = drafting.assignment_body(req, None)
    assert body == (
        "Условие\n"
        "Сделайте запрос.\n"
        "Источник: Документ — Задание\n"
        "\n"
        "Формат сдачи\n"
        "В материалах курса не указан. Уточните его перед публикацией.\n"
        "\n"
        "Критерии и шкала\n"
        "В материалах курса не указаны. Уточните их перед публикацией."
    )


def test_first_matching_role_wins_and_first_section_per_role():
    sections = [
        _section("usloviya-sdachi", "Условия сдачи", "условие"),  # task before format
        _section("format", "Формат", "формат"),
        _section("format-2", "Формат отчёта", "второй формат"),
        _section("shkala", "Шкала", "шкала"),
    ]
    req = drafting.find_requirements(sections, sections)
    assert [s.anchor for s in req.sections] == [
        "db/doc#usloviya-sdachi",
        "db/doc#format",
        "db/doc#shkala",
    ]


def test_assignment_without_a_task_section_quotes_the_top_hit(deps):
    hits = deps.materials.search(course_ids=["da"], query="JOIN")
    req = drafting.find_requirements(hits, [])
    assert req.document_title is None
    assert req.task is None and req.format is None and req.criteria is None
    assert req.fallback.anchor == "da/praktikum#tema-4-sql-join"
    assert req.sections == [req.fallback]
    body = drafting.assignment_body(req, None)
    assert body.startswith("Требования из материалов курса\n")
    assert "join_result.csv" in body
    assert "Источник: Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN" in body.splitlines()


@pytest.mark.parametrize("suggestions", [None, "  "])
def test_assignment_body_without_suggestions_has_no_suggestions_block(deps, suggestions):
    body = drafting.assignment_body(_db_requirements(deps), suggestions)
    assert "Предложения преподавателю" not in body
    assert body.endswith(f"Источник: {PRACTICE_TITLE} — Критерии и шкала")


def test_context_sections_put_the_base_document_first(deps):
    hits = _db_hits(deps)
    base = deps.materials.document_sections("db", "praktika-4")
    context = drafting.context_sections(hits, base)
    anchors = [s.anchor for s in context]
    assert anchors[: len(base)] == [s.anchor for s in base]
    base_anchors = {s.anchor for s in base}
    others = [h.anchor for h in hits if h.anchor not in base_anchors]
    assert anchors[len(base) :] == others[: len(anchors) - len(base)]
    assert len(anchors) == len(set(anchors))
    assert all(len(s.text) <= 1200 for s in context)
    assert sum(len(s.text) for s in context) <= 3500

    assert [s.anchor for s in drafting.context_sections(hits, base, limit_chars=100)] == [
        base[0].anchor
    ]


def test_context_sections_cut_long_texts():
    long = _section("zadanie", "Задание", "я" * 2000)
    (only,) = drafting.context_sections([long], [long])
    assert only.text == "я" * 1200


SUGGESTIONS_HEADER = (
    "Предложения преподавателю (нет в материалах курса, проверьте перед публикацией)"
)


def test_insert_addition_goes_before_the_suggestions_block(deps):
    body = drafting.assignment_body(_db_requirements(deps), "- Проверьте клиента без заказов.")
    edited = insert_addition(body, "Файл назовите по фамилии.")
    head, tail = body.split(SUGGESTIONS_HEADER)
    assert edited == f"{head}Файл назовите по фамилии.\n\n{SUGGESTIONS_HEADER}{tail}"


def test_insert_addition_is_appended_when_there_are_no_suggestions(deps):
    body = drafting.assignment_body(_db_requirements(deps), None)
    assert insert_addition(body, "Файл назовите по фамилии.") == (
        f"{body}\n\nФайл назовите по фамилии."
    )
    assert insert_addition("А\nБ\n", "В") == "А\nБ\n\nВ"


def test_replace_text_changes_every_exact_occurrence():
    assert replace_text("x и x\nи x", "x", "y") == "y и y\nи y"


def test_replace_text_tolerates_whitespace_differences():
    body = "Максимум — 10 баллов, шкала 6\n+ 4:\n- 6 баллов"
    assert replace_text(body, "шкала  6 + 4", "шкала 5 + 5") == (
        "Максимум — 10 баллов, шкала 5 + 5:\n- 6 баллов"
    )


def test_replace_text_of_a_missing_fragment_is_none():
    assert replace_text("Текст черновика.", "Другой текст", "x") is None


BODY = "Условие\nСделайте два запроса.  \n\nФормат\nСделайте два запроса.\n"


def test_numbered_lines_skip_empty_lines():
    assert numbered_lines(BODY) == [
        "Условие",
        "Сделайте два запроса.",
        "Формат",
        "Сделайте два запроса.",
    ]


def test_replace_line_replaces_exactly_that_line():
    assert replace_line(BODY, 4, "Сделайте три запроса.") == (
        "Условие\nСделайте два запроса.  \n\nФормат\nСделайте три запроса."
    )


def test_replace_line_with_empty_text_deletes_the_line():
    assert replace_line("А\n\nБ\n\nВ", 2, "") == "А\n\nВ"


def test_replace_line_zero_adds_the_text():
    assert replace_line(BODY, 0, "Файл назовите по фамилии.") == insert_addition(
        BODY, "Файл назовите по фамилии."
    )


def test_replace_line_out_of_range_is_none():
    assert replace_line(BODY, 0, "") is None
    assert replace_line(BODY, -1, "x") is None
    assert replace_line(BODY, len(numbered_lines(BODY)) + 1, "x") is None


def test_replace_text_respects_word_boundaries():
    assert replace_text("Шкала 6 + 4, файл practice6.sql, до 16:00", "6", "7") == (
        "Шкала 7 + 4, файл practice6.sql, до 16:00"
    )
    assert replace_text("Файл `practice4.sql`.", "practice4.sql", "join4.sql") == (
        "Файл `join4.sql`."
    )
    assert replace_text("Напишите «два» запроса.", "«два»", "«три»") == "Напишите «три» запроса."


# --- slides -----------------------------------------------------------------------------------

POINTS = ["Первый тезис.", "Второй тезис.", "Третий тезис."]
INNER_JOIN_EXAMPLE = (
    "SELECT o.id, c.name, o.amount\n"
    "FROM orders AS o\n"
    "INNER JOIN customers AS c ON c.id = o.customer_id;"
)


def _slides(deps, **over):
    hits = deps.materials.search(course_ids=["db"], query="JOIN", limit=5)
    base = drafting.base_document(hits, deps.materials.document_sections)
    args = {
        "topic": "SQL JOIN",
        "course_title": "Базы данных",
        "group": "ИС-21",
        "base_sections": base,
        "context": drafting.context_sections(hits, base),
        "points": POINTS,
        **over,
    }
    deck, _ = drafting.slides_plan(**args)
    return deck


def test_slides_plan_quotes_the_materials(deps):
    deck = _slides(deps)
    assert deck.title == "SQL JOIN" and deck.subtitle == "Базы данных, группа ИС-21"
    assert deck.goals == [
        "Научиться соединять таблицы запросами INNER JOIN и LEFT JOIN.",
        "Понимать, какие строки попадают в результат каждого вида соединения.",
    ]
    assert deck.explanation == POINTS
    assert deck.example == INNER_JOIN_EXAMPLE
    assert deck.practice == [
        "Напишите два запроса к базе shop:",
        # List items keep a mark, so the deck nests them under the line with the colon.
        "- INNER JOIN: список заказов с именем клиента (таблицы orders и customers).",
        "- LEFT JOIN: список всех клиентов с их заказами, включая клиентов без заказов.",
        "Добавьте пояснение: сравните результаты двух запросов и объясните, почему число строк"
        " различается.",
        "Один SQL-файл practice4.sql с двумя запросами.",
    ]


def test_slides_plan_without_a_group_names_the_course_only(deps):
    assert _slides(deps, group=None).subtitle == "Базы данных"


def test_slides_plan_without_a_course_title_or_group_names_the_topic(deps):
    assert _slides(deps, course_title="", group=None).subtitle == "SQL JOIN"


def test_slides_plan_quotes_the_chosen_format_section(deps):
    chosen = _section("pdf", "Формат сдачи", "Один PDF-файл practice4.pdf. Принимается только PDF.")
    deck = _slides(deps, format_override=chosen)
    assert deck.practice[-1] == "Один PDF-файл practice4.pdf."


def test_slides_plan_without_goals_takes_the_intro_and_without_code_has_no_example(deps):
    sections = deps.materials.document_sections("db", "praktika-4")
    base = [s for s in sections if s.section_title != "Цели"]
    deck = _slides(deps, base_sections=base, context=base)
    assert deck.goals == ["Практическое занятие по теме «SQL JOIN» курса «Базы данных»."]
    assert deck.example is None


def test_slides_plan_cuts_a_long_line_at_a_word():
    long = "слово " * 60
    section = Section(
        anchor="db/x#zadanie",
        course_id="db",
        document_slug="x",
        document_title="X",
        section_title="Задание",
        text=long,
    )
    deck, _ = drafting.slides_plan(
        topic="X",
        course_title="Базы данных",
        group=None,
        base_sections=[section],
        context=[section],
        points=POINTS,
    )
    assert len(deck.practice[0]) <= 240 and deck.practice[0].endswith("слово…")


def _slide_section(slug, title, text, document="X"):
    return Section(
        anchor=f"db/{slug}#{title}",
        course_id="db",
        document_slug=slug,
        document_title=document,
        section_title=title,
        text=text,
    )


def test_slides_plan_returns_the_quoted_sections_in_order(deps):
    hits = deps.materials.search(course_ids=["db"], query="JOIN", limit=5)
    base = drafting.base_document(hits, deps.materials.document_sections)
    _, used = drafting.slides_plan(
        topic="SQL JOIN",
        course_title="Базы данных",
        group=None,
        base_sections=base,
        context=drafting.context_sections(hits, base),
        points=POINTS,
    )
    assert [s.anchor for s in used] == [
        "db/praktika-4#celi",
        "db/lekciya-4#inner-join",
        "db/praktika-4#zadanie",
        "db/praktika-4#format-sdachi",
    ]


def test_points_context_leaves_out_the_goals_the_goals_slide_quotes(deps):
    hits = deps.materials.search(course_ids=["db"], query="JOIN", limit=5)
    base = drafting.base_document(hits, deps.materials.document_sections)
    context = drafting.context_sections(hits, base)
    assert "db/praktika-4#celi" in [s.anchor for s in context]
    kept = drafting.points_context(base, context)
    assert kept == [s for s in context if s.anchor != "db/praktika-4#celi"]


def test_points_context_keeps_the_goals_when_they_are_the_only_section(deps):
    goals = deps.materials.get_section("db/praktika-4#celi")
    assert drafting.points_context([goals], [goals]) == [goals]


def test_points_context_keeps_the_intro_the_goals_slide_takes_a_sentence_of(deps):
    # Empty goals: the goals slide shows the intro's first sentence, not the section.
    sections = deps.materials.document_sections("db", "praktika-4")
    base = [s for s in sections if s.section_title != "Цели"]
    assert drafting.points_context(base, base) == base


AGGREGATION = "db/metodichka#praktika-po-agregacii"
LECTURE = "db/lekciya-4#inner-join"
GOALS = "db/praktika-4#celi"


def _topical_slides(deps, context, lookup=None):
    return drafting.slides_plan(
        topic="SQL JOIN",
        search="практика 4 JOIN",
        course_title="Базы данных",
        group=None,
        base_sections=[deps.materials.get_section(GOALS)],
        context=context,
        points=POINTS,
        lookup=lookup,
    )


def test_slides_plan_takes_the_example_about_the_topic(deps):
    aggregation = deps.materials.get_section(AGGREGATION)
    lecture = deps.materials.get_section(LECTURE)
    asked = []
    deck, used = _topical_slides(deps, [aggregation, lecture], lookup=asked.append)
    assert deck.example == INNER_JOIN_EXAMPLE
    assert [s.anchor for s in used] == [GOALS, LECTURE]
    assert asked == []  # the context had the example: no lookup


def test_slides_plan_looks_the_example_up_when_the_context_has_none(deps):
    aggregation = deps.materials.get_section(AGGREGATION)
    asked = []

    def lookup(query):
        asked.append(query)
        return deps.materials.search(course_ids=["db"], query=query, limit=10)

    deck, used = _topical_slides(deps, [aggregation], lookup=lookup)
    assert "JOIN" in deck.example and "GROUP BY" not in deck.example
    assert deck.example == INNER_JOIN_EXAMPLE
    assert LECTURE in [s.anchor for s in used]
    assert AGGREGATION not in [s.anchor for s in used]
    assert len(asked) == 1 and "join" in asked[0].lower()


def test_slides_plan_without_topical_code_in_the_course_takes_the_first_block(deps):
    aggregation = deps.materials.get_section(AGGREGATION)
    deck, used = _topical_slides(deps, [aggregation], lookup=lambda query: [aggregation])
    assert deck.example.startswith("SELECT customer_id, COUNT(*)")
    assert [s.anchor for s in used] == [GOALS, AGGREGATION]


def test_slides_plan_compares_the_topic_with_the_code_only():
    # «join» in the prose of the first section does not make its GROUP BY query the example.
    prose = _slide_section("a", "А", "Про JOIN.\n```sql\nSELECT a FROM t GROUP BY a;\n```")
    joined = "SELECT * FROM a left join b ON a.id = b.id;"
    code = _slide_section("b", "Б", f"Текст.\n```sql\n{joined}\n```")
    goals = _slide_section("x", "Цели", "Цель.")
    deck, used = drafting.slides_plan(
        topic="SQL JOIN",
        course_title="Базы данных",
        group=None,
        base_sections=[goals],
        context=[prose, code],
        points=POINTS,
    )
    assert deck.example == joined
    assert [s.anchor for s in used] == [goals.anchor, code.anchor]


def _example(context, topic="SQL JOIN", search="", lookup=None):
    deck, _ = drafting.slides_plan(
        topic=topic,
        search=search,
        course_title="Базы данных",
        group=None,
        base_sections=[_slide_section("x", "Цели", "Цель.")],
        context=context,
        points=POINTS,
        lookup=lookup,
    )
    return deck.example


def _coded(slug, code, title="Пример"):
    return _slide_section(slug, title, f"Текст.\n```sql\n{code}\n```")


def test_a_topic_word_matches_only_as_a_whole_word():
    sqlite = _coded("a", "SELECT name FROM sqlite_master;")
    comment = _coded("b", "-- sql\nSELECT 1;")
    assert _example([sqlite, comment]) == "-- sql\nSELECT 1;"
    assert _example([_coded("a", "SELECT * FROM rejoined;"), comment]) == "-- sql\nSELECT 1;"


def test_the_block_with_the_most_topic_words_wins():
    comment = _coded("a", "-- SQL\nSELECT 1;")
    joined = _coded("b", "SELECT * FROM a INNER JOIN b ON a.id = b.a_id;")
    # «sql», «join» and «inner» are topic words: the JOIN block has two, the comment one.
    example = _example([comment, joined], search="INNER JOIN")
    assert example == "SELECT * FROM a INNER JOIN b ON a.id = b.a_id;"
    # A tie keeps the first block in order.
    assert _example([comment, joined]) == "-- SQL\nSELECT 1;"


def test_no_topic_words_make_no_lookup():
    def lookup(query):
        raise AssertionError(f"looked up {query!r}")

    assert _example([_coded("a", "SELECT 1;")], topic="по 4", lookup=lookup) == "SELECT 1;"


def test_a_russian_topic_finds_its_example_by_the_section_title(deps):
    aggregation = deps.materials.get_section(AGGREGATION)
    lecture = deps.materials.get_section(LECTURE)
    example = _example([lecture, aggregation], topic="Агрегация", search="агрегирование данных")
    assert "GROUP BY" in example
    # The title rule also reads the lookup's sections.
    found = _example(
        [lecture], topic="Агрегация", search="агрегирование данных", lookup=lambda q: [aggregation]
    )
    assert "GROUP BY" in found


def test_a_join_lesson_searched_in_russian_still_gets_the_join_query(deps):
    aggregation = deps.materials.get_section(AGGREGATION)
    lecture = deps.materials.get_section(LECTURE)
    assert _example([aggregation, lecture], search="соединения таблиц") == INNER_JOIN_EXAMPLE


def test_slides_plan_never_makes_an_empty_slide():
    goals = _slide_section("x", "Цели", "  \n- \n")
    task = _slide_section("x", "Задание", "\n   \n")
    deck, used = drafting.slides_plan(
        topic="SQL JOIN",
        course_title="Базы данных",
        group=None,
        base_sections=[goals, task],
        context=[goals, task],
        points=POINTS,
    )
    assert deck.goals == ["Тема занятия: SQL JOIN"]
    assert deck.practice == [drafting.NO_TASK]
    assert used == []


def test_slides_plan_ignores_an_unclosed_code_fence():
    section = _slide_section("x", "Задание", "Запрос:\n```sql\nSELECT 1;\n")
    deck, _ = drafting.slides_plan(
        topic="X",
        course_title="Базы данных",
        group=None,
        base_sections=[section],
        context=[section],
        points=POINTS,
    )
    assert deck.example is None


# --- conflicting submission formats (D5) ------------------------------------------------------


def _note(anchor_slug, title, text, course_id="db"):
    return Section(
        anchor=f"{course_id}/note#{anchor_slug}",
        course_id=course_id,
        document_slug="note",
        document_title="Дополнение",
        section_title=title,
        text=text,
    )


@pytest.mark.parametrize(
    ("text", "formats"),
    [
        ("Один SQL-файл `practice4.sql` с двумя запросами.", {"sql"}),
        ("Сдайте practice4.sql.", {"sql"}),
        ("Сдайте PDF-файлом `practice4.pdf`. Включите оба SQL-запроса.", {"pdf"}),
        ("Что сдавать: CSV-файл `summary.csv`.", {"csv"}),
        ("Отчёт в .docx и архив ZIP.", {"docx", "zip"}),
        ("Формат файла указан в описании каждой практики.", set()),
        ("Напишите SQL-запрос к базе.", set()),
    ],
)
def test_submission_formats(text, formats):
    assert drafting.submission_formats(text) == formats


def test_format_conflict_finds_the_pdf_addendum(deps, clock):
    set_pdf_conflict(deps.conn, clock, True)
    base = deps.materials.document_sections("db", "praktika-4")
    (addendum,) = deps.materials.document_sections("db", "praktika-4-format-pdf")
    fmt = drafting.find_requirements([], base).format
    first, second = drafting.format_conflict([fmt, addendum])
    assert (first.anchor, second.anchor) == (fmt.anchor, addendum.anchor)


def test_demo_materials_without_the_addendum_have_no_conflict(deps):
    sections = [
        section
        for course_id, slug in (
            ("db", "praktika-4"),
            ("db", "metodichka"),
            ("db", "lekciya-4"),
            ("da", "praktikum"),
        )
        for section in deps.materials.document_sections(course_id, slug)
    ]
    assert drafting.format_conflict(sections) is None


def test_format_conflict_needs_two_submission_sections_of_one_course():
    sql = _note("a", "Формат сдачи", "Один SQL-файл practice4.sql.")
    pdf = _note("b", "Формат сдачи", "Только PDF.")
    same = _note("c", "Сдача работы", "Сдайте practice4.sql.")
    not_submission = _note("d", "Учебная база", "Скачайте базу shop.pdf.")
    other_course = _note("e", "Формат сдачи", "Только PDF.", course_id="da")
    assert drafting.format_conflict([sql, same]) is None
    assert drafting.format_conflict([sql, not_submission]) is None
    assert drafting.format_conflict([sql, other_course]) is None
    assert drafting.format_conflict([sql, same, pdf]) == (sql, pdf)


LECTURE_FORMATS = "Слайды лекции выложены в формате PDF, примеры JOIN в формате CSV."


@pytest.mark.parametrize(
    ("title", "text", "speaks"),
    [
        ("Материалы лекции", LECTURE_FORMATS, False),  # wave 8: «формат» alone is no cue
        ("Формат", "Файлы в формате PDF.", False),
        ("Формат сдачи", "Только PDF.", True),  # the title is about submission
        ("Сдача работы", "Один SQL-файл practice4.sql.", True),
        ("Материалы", "Работы присылайте в формате PDF.", True),
        ("Материалы", "Отчёт загружается в формате DOCX.", True),
        ("Материалы", "Архив отправьте как ZIP.", True),
        ("Материалы", "Что сдавать: CSV-файл summary.csv.", True),
        ("Требования", "Работы принимаются в формате PDF.", True),  # fix 3
        ("Требования", "Отчёт оформляется в формате PDF.", True),  # fix 3
        # The known limit: a format demanded with no submission word is not seen.
        ("Требования", "Файл должен быть в формате PDF.", False),
        # The submission word must be in the sentence that names the format.
        ("Материалы", "Работы сдаются в срок. Слайды выложены в формате PDF.", False),
        ("Материалы", "Работа сдаётся вовремя. Пример: файл demo.sql.", False),
    ],
)
def test_a_section_speaks_about_submission_only_with_a_submission_word(title, text, speaks):
    assert drafting.names_submission_format(_note("x", title, text)) is speaks


def test_a_lecture_naming_formats_is_no_conflict_but_the_demo_pair_is(deps, clock):
    base = deps.materials.document_sections("db", "praktika-4")
    fmt = drafting.find_requirements([], base).format
    lecture = _doc_section("lekciya-4", "Лекция 4. Соединения таблиц", "Материалы", LECTURE_FORMATS)
    assert drafting.format_conflict([fmt, lecture]) is None
    set_pdf_conflict(deps.conn, clock, True)
    (addendum,) = deps.materials.document_sections("db", "praktika-4-format-pdf")
    assert drafting.format_conflict([fmt, lecture, addendum]) == (fmt, addendum)


def test_chosen_format_section_replaces_the_base_one(deps):
    base = deps.materials.document_sections("db", "praktika-4")
    chosen = _note("pdf", "Формат сдачи", "Сдайте одним PDF-файлом. Принимается только PDF.")
    req = drafting.find_requirements([], base, format_override=chosen)
    assert req.format == chosen and req.task.anchor == "db/praktika-4#zadanie"
    body = drafting.assignment_body(req, None)
    assert (
        "Формат сдачи\nСдайте одним PDF-файлом. Принимается только PDF.\n"
        "Источник: Дополнение — Формат сдачи"
    ) in body
    assert "practice4.sql" not in body


def _doc_section(slug, document, title, text):
    return Section(
        anchor=f"db/{slug}#{title}",
        course_id="db",
        document_slug=slug,
        document_title=document,
        section_title=title,
        text=text,
    )


def test_sections_about_different_works_do_not_conflict():
    theme_3 = _doc_section("p", "Практикум", "Тема 3. Фильтрация", "Что сдавать: CSV-файл.")
    theme_5 = _doc_section("p", "Практикум", "Тема 5. Отчёт", "Что сдавать: отчёт в PDF.")
    assert drafting.format_conflict([theme_3, theme_5]) is None


def test_a_numbered_work_conflicts_with_a_general_rule():
    practice = _doc_section(
        "praktika-4", "Практика 4. Соединения таблиц (JOIN)", "Формат сдачи", "Один SQL-файл."
    )
    general = _doc_section("rules", "Методичка", "Сдача работ", "Все работы сдаются в PDF.")
    assert drafting.format_conflict([practice, general]) == (practice, general)


def test_the_same_work_named_in_another_case_conflicts():
    practice = _doc_section("a", "Практика 4", "Формат сдачи", "Один SQL-файл.")
    addendum = _doc_section("b", "Дополнение к практике 4", "Сдача", "Только PDF.")
    other = _doc_section("c", "Дополнение к практике 5", "Сдача", "Только PDF.")
    assert drafting.format_conflict([practice, addendum]) == (practice, addendum)
    assert drafting.format_conflict([practice, other]) is None


def test_a_submission_cue_starts_a_word():
    practice = _doc_section("a", "Практика 4", "Формат сдачи", "Один SQL-файл.")
    course = _doc_section("b", "Курс", "Информатика", "Лекции лежат в PDF.")
    assert drafting.format_conflict([practice, course]) is None
