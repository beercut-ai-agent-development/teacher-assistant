"""An editable PPTX deck rendered from a plan over one of two Slide Master templates.

Every text is a plain run in a placeholder, so the teacher can edit the deck; nothing is a
picture.
"""

import re
from collections.abc import Sequence
from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlencode

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.oxml.ns import qn
from pptx.text.text import _Paragraph
from pptx.util import Pt
from pydantic import BaseModel, Field, StringConstraints

TemplateName = Literal["sage", "midnight"]
TEMPLATES_DIR = Path(__file__).with_name("templates")
LINK_COLORS = {"sage": "185C42", "midnight": "86DCFA"}
BULLET_CHARS = 240

Bullet = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=BULLET_CHARS)
]

TITLE_LAYOUT = "Title Slide"
BODY_LAYOUT = "Title and Body"
CODE_FONT = "Courier New"
EXAMPLE_LINES = 12  # a longer example is cut and the line «…» added
EXAMPLE_LINE_CHARS = 100  # a longer example line is cut and «…» added
NAME_CHARS = 80  # the file name before `.pptx`

# The body placeholder of both templates in points (width less the bullet indent, height with
# a margin), the font sizes tried, largest first, and average character widths in em.
_BODY_WIDTH = 834.0
_BODY_HEIGHT = 300.0
_FONT_SIZES = (28, 24, 22, 20, 18, 16, 14, 12)
_PARAGRAPH_GAP = 10.0  # the masters' space before a paragraph
_TEXT_EM, _CODE_EM = 0.6, 0.62

_UNSAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


class PresentationPlan(BaseModel):
    title: Bullet
    subtitle: Bullet
    goals: list[Bullet] = Field(min_length=1)
    explanation: list[Bullet] = Field(min_length=1)
    example: str | None = None  # a code block, shown verbatim in a monospace font
    practice: list[Bullet] = Field(min_length=1)


def file_name(topic: str, group: str | None) -> str:
    """`{topic}.pptx`, or `{topic}, {group}.pptx`; unsafe characters become one space and the
    topic is cut so the name before `.pptx` has at most 80 characters."""
    suffix = f", {group}" if group else ""
    safe = " ".join(_UNSAFE_NAME.sub(" ", topic).split())
    safe = safe[: NAME_CHARS - len(suffix)].rstrip() or "Презентация"
    return f"{safe}{suffix}.pptx"


def _example_lines(example: str) -> list[str]:
    """At most 12 lines of the example, each at most 100 characters, cut lines marked «…»."""
    lines = [
        line if len(line) <= EXAMPLE_LINE_CHARS else f"{line[:EXAMPLE_LINE_CHARS]}…"
        for line in example.splitlines()
    ]
    return lines if len(lines) <= EXAMPLE_LINES else [*lines[:EXAMPLE_LINES], "…"]


def _font_size(texts: Sequence[str], code: Sequence[str] = ()) -> int:
    """The largest size at which the paragraphs fit the body placeholder."""
    for size in _FONT_SIZES:
        line_height = size * 1.1
        lines = 0
        for text, width in [*((t, _TEXT_EM) for t in texts), *((c, _CODE_EM) for c in code)]:
            per_line = max(1, int(_BODY_WIDTH / (size * width)))
            lines += max(1, -(-len(text) // per_line))
        gaps = _PARAGRAPH_GAP * (len(texts) + len(code))
        if lines * line_height + gaps <= _BODY_HEIGHT:
            return size
    return _FONT_SIZES[-1]


def _no_bullet(paragraph: _Paragraph) -> None:
    p_pr = paragraph._p.get_or_add_pPr()
    p_pr.set("marL", "0")
    p_pr.set("indent", "0")
    p_pr.insert(0, p_pr.makeelement(qn("a:buNone"), {}))


def _body_slide(
    deck,
    title: str,
    bullets: Sequence[str],
    *,
    code: Sequence[str] = (),
    links: Sequence[str] = (),
    link_color: str = "",
) -> None:
    slide = deck.slides.add_slide(deck.slide_layouts.get_by_name(BODY_LAYOUT))
    slide.shapes.title.text = title
    frame = slide.placeholders[1].text_frame
    size = Pt(_font_size(bullets, code))
    for index, text in enumerate([*bullets, *code]):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        run = paragraph.add_run()
        run.text = text
        run.font.size = size
        if index >= len(bullets):
            run.font.name = CODE_FONT
            _no_bullet(paragraph)
        elif index < len(links):
            run.hyperlink.address = links[index]
            run.font.color.rgb = RGBColor.from_string(link_color)


def slide_count(content: bytes) -> int:
    """The number of slides in a rendered deck."""
    return len(Presentation(BytesIO(content)).slides)


def render_presentation(
    plan: PresentationPlan,
    sources: Sequence[tuple[str, str]],
    origin: str,
    template: TemplateName = "sage",
) -> bytes:
    """The deck as PPTX bytes; `sources` are (anchor, title) pairs linked under `origin`.

    Without sources the deck has no sources slide.
    """
    deck = Presentation(str(TEMPLATES_DIR / f"{template}.pptx"))
    deck.core_properties.title = plan.title
    title_slide = deck.slides.add_slide(deck.slide_layouts.get_by_name(TITLE_LAYOUT))
    title_slide.shapes.title.text = plan.title
    title_slide.placeholders[1].text = plan.subtitle
    _body_slide(deck, "Цели", plan.goals)
    code = _example_lines(plan.example) if plan.example else []
    _body_slide(deck, "Объяснение с примером", plan.explanation, code=code)
    _body_slide(deck, "Практическое задание", plan.practice)
    if sources:
        base = origin.rstrip("/")
        _body_slide(
            deck,
            "Источники",
            [label for _, label in sources],
            links=[f"{base}/api/sources?{urlencode({'anchor': anchor})}" for anchor, _ in sources],
            link_color=LINK_COLORS[template],
        )
    output = BytesIO()
    deck.save(output)
    return output.getvalue()
