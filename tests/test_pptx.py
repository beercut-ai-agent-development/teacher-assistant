from io import BytesIO

import pytest
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pydantic import ValidationError

from app.export.pptx import PresentationPlan, file_name, render_presentation, slide_count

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


def test_example_lines_are_monospace():
    deck = open_deck(render_presentation(deck_plan(), SOURCES, "", "sage"))
    body = deck.slides[2].placeholders[1].text_frame.paragraphs
    assert all(p.runs[0].font.name == "Courier New" for p in body[3:])
    assert body[0].runs[0].font.name is None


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
    paragraphs = deck.slides[2].placeholders[1].text_frame.paragraphs[3:]
    assert len(paragraphs) <= 13 and paragraphs[-1].text == "…"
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
