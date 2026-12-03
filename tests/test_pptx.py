from io import BytesIO

import pytest
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_FILL
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml.ns import qn
from pydantic import ValidationError

from app.export.pptx import (
    _TEXT_EM,
    TEMPLATES_DIR,
    PresentationPlan,
    file_name,
    render_presentation,
    slide_count,
)

SOURCES = [
    ("db/praktika-4#celi", "Практика 4. Соединения таблиц (JOIN) — Цели"),
    ("db/lekciya-4#inner-join", "Лекция 4. Соединения таблиц — INNER JOIN"),
]
EXAMPLE = (
    "SELECT o.id, c.name\nFROM orders AS o\nINNER JOIN customers AS c ON c.id = o.customer_id;"
)


def deck_plan(**over):
    fields = {
        "title": "SQL JOIN",
        "subtitle": "Базы данных, группа ИС-21",
        "goals": ["Научиться соединять таблицы.", "Понимать, какие строки попадают в результат."],
        "explanation": ["Первый тезис.", "Второй тезис.", "Третий тезис."],
        "example": EXAMPLE,
        "practice": ["Напишите два запроса к базе shop:", "INNER JOIN: список заказов."],
        **over,
    }
    return PresentationPlan(**fields)


def open_deck(content):
    return Presentation(BytesIO(content))


def texts(slide):
    return [
        p.text
        for shape in slide.shapes
        if shape.has_text_frame
        for p in shape.text_frame.paragraphs
    ]


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_deck_has_the_title_slide_and_four_content_slides(template):
    deck = open_deck(render_presentation(deck_plan(), SOURCES, "", template))
    titles = [slide.shapes.title.text for slide in deck.slides]
    assert titles == [
        "SQL JOIN",
        "Цели",
        "Объяснение с примером",
        "Практическое задание",
        "Источники",
    ]
    assert deck.slides[0].slide_layout.name == "Title Slide"
    assert "Базы данных, группа ИС-21" in texts(deck.slides[0])
    assert all(slide.slide_layout.name == "Title and Body" for slide in list(deck.slides)[1:])
    assert deck.core_properties.title == "SQL JOIN"


def test_every_text_is_editable_and_there_are_no_pictures():
    deck = open_deck(render_presentation(deck_plan(), SOURCES, "", "sage"))
    for slide in deck.slides:
        assert all(shape.shape_type != MSO_SHAPE_TYPE.PICTURE for shape in slide.shapes)
    assert texts(deck.slides[1]) == ["Цели", *deck_plan().goals]
    explanation = texts(deck.slides[2])
    assert explanation[1:4] == deck_plan().explanation
    assert explanation[4:] == EXAMPLE.splitlines()
    assert texts(deck.slides[3])[1:] == deck_plan().practice
    for slide in deck.slides:
        for shape in slide.shapes:
            if shape.has_text_frame:
                for paragraph in shape.text_frame.paragraphs:
                    assert paragraph.text == "".join(run.text for run in paragraph.runs)


def example_shape(slide):
    (shape,) = [s for s in slide.shapes if s.has_text_frame and not s.is_placeholder]
    return shape


def test_example_lines_are_monospace():
    deck = open_deck(render_presentation(deck_plan(), SOURCES, "", "sage"))
    body = deck.slides[2].placeholders[1].text_frame.paragraphs
    assert [p.text for p in body] == deck_plan().explanation
    assert body[0].runs[0].font.name is None
    code = example_shape(deck.slides[2]).text_frame.paragraphs
    assert all(p.runs[0].font.name == "Courier New" for p in code)


def test_without_an_example_the_slide_has_the_points_only():
    deck = open_deck(render_presentation(deck_plan(example=None), SOURCES, "", "sage"))
    assert texts(deck.slides[2])[1:] == deck_plan().explanation


def test_sources_link_to_the_sources_route():
    deck = open_deck(render_presentation(deck_plan(), SOURCES, "", "sage"))
    runs = [p.runs[0] for p in deck.slides[4].placeholders[1].text_frame.paragraphs]
    assert [run.text for run in runs] == [label for _, label in SOURCES]
    assert runs[0].hyperlink.address == "/api/sources?anchor=db%2Fpraktika-4%23celi"
    with_origin = open_deck(
        render_presentation(deck_plan(), SOURCES, "https://stand.example/", "sage")
    )
    link = with_origin.slides[4].placeholders[1].text_frame.paragraphs[1].runs[0].hyperlink
    assert link.address == "https://stand.example/api/sources?anchor=db%2Flekciya-4%23inner-join"


def test_long_bullets_get_a_smaller_font():
    short = open_deck(render_presentation(deck_plan(), SOURCES, "", "sage"))
    long_practice = [f"Строка задания номер {'длинная ' * 25}"[:240] for _ in range(6)]
    long = open_deck(render_presentation(deck_plan(practice=long_practice), SOURCES, "", "sage"))
    short_size = short.slides[3].placeholders[1].text_frame.paragraphs[0].runs[0].font.size
    long_size = long.slides[3].placeholders[1].text_frame.paragraphs[0].runs[0].font.size
    assert long_size < short_size


def test_a_long_example_is_cut():
    block = "\n".join(f"{n:02d} " + "x" * 300 for n in range(60))
    deck = open_deck(render_presentation(deck_plan(example=block), SOURCES, "", "sage"))
    paragraphs = example_shape(deck.slides[2]).text_frame.paragraphs
    assert len(paragraphs) == 9 and paragraphs[-1].text == "…"
    assert all(len(run.text) <= 101 for p in paragraphs for run in p.runs)
    assert paragraphs[0].text == "00 " + "x" * 97 + "…"


def test_special_characters_stay_intact():
    text = "a < b && c\tтаб"
    deck = open_deck(render_presentation(deck_plan(goals=[text]), SOURCES, "", "sage"))
    assert texts(deck.slides[1])[1] == text


def test_slide_count():
    assert slide_count(render_presentation(deck_plan(), SOURCES, "", "sage")) == 5
    assert slide_count(render_presentation(deck_plan(), [], "", "sage")) == 4


def test_plan_limits():
    with pytest.raises(ValidationError):
        deck_plan(goals=["x" * 241])
    with pytest.raises(ValidationError):
        deck_plan(practice=[])
    assert deck_plan(goals=["x" * 240]).goals == ["x" * 240]


@pytest.mark.parametrize(
    ("topic", "group", "name"),
    [
        ("SQL JOIN", "ИС-21", "SQL JOIN, ИС-21.pptx"),
        ("SQL JOIN", None, "SQL JOIN.pptx"),
        ('Практика 4: "JOIN" / LEFT?', None, "Практика 4 JOIN LEFT.pptx"),
        ("///", None, "Презентация.pptx"),
        ("Т" * 100, "ИС-21", "Т" * 73 + ", ИС-21.pptx"),
        ("Т" * 100, None, "Т" * 80 + ".pptx"),
    ],
)
def test_file_name(topic, group, name):
    assert file_name(topic, group) == name


def template_style(template, idx):
    """(colour, font) of the first level of a placeholder of the template's content layout."""
    layout = Presentation(str(TEMPLATES_DIR / f"{template}.pptx")).slide_layouts.get_by_name(
        "Title and Body"
    )
    (rpr,) = layout.placeholders[idx]._element.xpath("./p:txBody/a:lstStyle/a:lvl1pPr/a:defRPr")
    color = rpr.find(qn("a:solidFill")).find(qn("a:srgbClr")).get("val")
    return RGBColor.from_string(color), rpr.find(qn("a:latin")).get("typeface")


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_title_slide_uses_the_template_colours_and_font(template):  # wave 4a
    slide = open_deck(render_presentation(deck_plan(), SOURCES, "", template)).slides[0]
    title_style, body_style = template_style(template, 0), template_style(template, 1)
    assert title_style != body_style
    for shape, (color, font) in (
        (slide.placeholders[0], title_style),
        (slide.placeholders[1], body_style),
    ):
        (paragraph,) = shape.text_frame.paragraphs
        (run,) = paragraph.runs
        assert (run.font.color.rgb, run.font.name) == (color, font)


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_the_example_is_one_tinted_monospace_block(template):  # wave 4b
    deck = open_deck(render_presentation(deck_plan(), SOURCES, "", template))
    slide = deck.slides[2]
    body = slide.placeholders[1]
    code = example_shape(slide)
    assert [p.text for p in code.text_frame.paragraphs] == EXAMPLE.splitlines()
    assert code.top >= body.top + body.height and code.top + code.height <= deck.slide_height
    assert (code.left, code.width) == (body.left, body.width)
    assert code.fill.type == MSO_FILL.SOLID
    background = deck.slide_master.background.fill.fore_color.rgb
    assert code.fill.fore_color.rgb != background
    color, _ = template_style(template, 1)
    sizes = set()
    for paragraph in code.text_frame.paragraphs:
        assert paragraph.space_before == 0 and paragraph.space_after == 0
        assert paragraph.line_spacing == 1.0
        (run,) = paragraph.runs
        assert run.font.name == "Courier New" and run.font.color.rgb == color
        sizes.add(run.font.size)
    assert len(sizes) == 1


def test_items_under_a_line_with_a_colon_are_second_level():  # wave 4c
    practice = [
        "Напишите два запроса к базе shop:",
        "- INNER JOIN: список заказов.",
        "- LEFT JOIN: список клиентов.",
        "Добавьте пояснение: сравните результаты.",
        "- Отдельный пункт без вводной строки.",
        "Один SQL-файл practice4.sql.",
    ]
    deck = open_deck(render_presentation(deck_plan(practice=practice), SOURCES, "", "sage"))
    paragraphs = deck.slides[3].placeholders[1].text_frame.paragraphs
    assert [(p.text, p.level) for p in paragraphs] == [
        ("Напишите два запроса к базе shop:", 0),
        ("INNER JOIN: список заказов.", 1),
        ("LEFT JOIN: список клиентов.", 1),
        ("Добавьте пояснение: сравните результаты.", 0),
        ("Отдельный пункт без вводной строки.", 0),
        ("Один SQL-файл practice4.sql.", 0),
    ]


def test_list_marks_are_dropped_on_the_practice_slide_only():  # fix 6
    sources = [("db/vvedenie#intro", "1. Введение — Цели"), ("db/x#a", "- Раздел")]
    goals = ["Цели занятия:", "- Первая цель."]
    deck = open_deck(render_presentation(deck_plan(goals=goals), sources, "", "sage"))
    assert texts(deck.slides[1])[1:] == goals
    assert [p.level for p in deck.slides[1].placeholders[1].text_frame.paragraphs] == [0, 0]
    assert texts(deck.slides[4])[1:] == ["1. Введение — Цели", "- Раздел"]


OWASP_TITLE = "Лекция 5. Безопасность веб-приложений: OWASP Top 10:2025"
LIMIT_TEXT = ("Безопасность веб-приложений и защита данных " * 6)[:240]


def title_slide_geometry(template, idx):
    """(width, height, template size) in points of a placeholder of the «Title Slide» layout."""
    layout = Presentation(str(TEMPLATES_DIR / f"{template}.pptx")).slide_layouts.get_by_name(
        "Title Slide"
    )
    shape = layout.placeholders[idx]
    (rpr,) = shape._element.xpath("./p:txBody/a:lstStyle/a:lvl1pPr/a:defRPr")
    return shape.width / 12700, shape.height / 12700, int(rpr.get("sz")) / 100


def title_slide_size(template, idx, text):
    """The size a text gets on the title slide, as the run sets it or else the layout does."""
    slide = open_deck(render_presentation(deck_plan(**{TITLE_FIELDS[idx]: text}), [], "", template))
    run = slide.slides[0].placeholders[idx].text_frame.paragraphs[0].runs[0]
    return run.font.size.pt if run.font.size else title_slide_geometry(template, idx)[2]


TITLE_FIELDS = {0: "title", 1: "subtitle"}


def needed_height(text, size, width):
    per_line = max(1, int(width / (size * _TEXT_EM)))
    return -(-len(text) // per_line) * size * 1.1


@pytest.mark.parametrize("template", ["sage", "midnight"])
@pytest.mark.parametrize("idx", [0, 1])
@pytest.mark.parametrize("text", [OWASP_TITLE, LIMIT_TEXT])
def test_title_slide_texts_fit_their_placeholders(template, idx, text):  # title-fit
    width, height, _ = title_slide_geometry(template, idx)
    size = title_slide_size(template, idx, text)
    assert needed_height(text, size, width) <= height


@pytest.mark.parametrize("template", ["sage", "midnight"])
@pytest.mark.parametrize("idx", [0, 1])
def test_a_short_title_slide_text_keeps_the_template_size(template, idx):  # title-fit
    text = ["SQL JOIN", "Базы данных, группа ИС-21"][idx]
    assert title_slide_size(template, idx, text) == title_slide_geometry(template, idx)[2]


REAL_TITLES = [
    "Объектно-ориентированное программирование: наследование и полиморфизм",
    "Многоуровневая архитектура клиент-серверных веб-приложений и микросервисов",
    "Щербаков Ш. Шифрование широковещательных сообщений в ширококанальных сетей",
]


@pytest.mark.parametrize("template", ["sage", "midnight"])
@pytest.mark.parametrize("title", REAL_TITLES)
def test_realistic_titles_get_a_size_that_fits_in_real_bold_metrics(template, title):  # title-fit
    # 28 pt is the largest size at which these wrap to two lines in Arial Bold at 768 pt wide.
    assert title_slide_size(template, 0, title) <= 28


@pytest.mark.parametrize("template", ["sage", "midnight"])
def test_title_slide_without_a_template_size_is_left_alone(template):  # title-fit
    from app.export import pptx as module

    deck = Presentation(str(TEMPLATES_DIR / f"{template}.pptx"))
    layout = deck.slide_layouts.get_by_name("Title Slide")
    for rpr in layout.placeholders[0]._element.xpath("./p:txBody/a:lstStyle/a:lvl1pPr/a:defRPr"):
        del rpr.attrib["sz"]
    module._title_slide(deck, REAL_TITLES[0], "Подзаголовок")
    run = deck.slides[-1].placeholders[0].text_frame.paragraphs[0].runs[0]
    assert run.font.size is None
