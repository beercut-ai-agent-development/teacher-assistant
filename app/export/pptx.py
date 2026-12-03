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
from pptx.slide import SlideLayout
from pptx.util import Emu, Pt
from pydantic import BaseModel, Field, StringConstraints, model_validator

TemplateName = Literal["sage", "midnight"]
TEMPLATES_DIR = Path(__file__).with_name("templates")
LINK_COLORS = {"sage": "185C42", "midnight": "86DCFA"}
# The example's background: a tint of each template's slide background.
CODE_FILLS = {"sage": "E3EBDF", "midnight": "1E3A52"}
BULLET_CHARS = 240

Bullet = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=BULLET_CHARS)
]

TITLE_LAYOUT = "Title Slide"
BODY_LAYOUT = "Title and Body"
EXPLANATION_TITLE = "Объяснение с примером"
PRACTICE_TITLE = "Практическое задание"
# The last slide of a deck the model wrote: its content is not from the course materials.
NOTICE_TITLE = "Не из материалов курса"
CODE_FONT = "Courier New"
EXAMPLE_LINES = 8  # a longer example is cut and the line «…» added
EXAMPLE_LINE_CHARS = 100  # a longer example line is cut and «…» added
NAME_CHARS = 80  # the file name before `.pptx`

# The body placeholder of both templates in points (width less the bullet indent, height with
# a margin), the font sizes tried, largest first, and average character widths in em.
_BODY_WIDTH = 834.0
_BODY_HEIGHT = 300.0
_FONT_SIZES = (28, 24, 22, 20, 18, 16, 14, 12)
# The title slide: wider average character (em) for bold or large text, taller lines.
_TITLE_EM, _TITLE_LINE = 0.66, 1.2
_TITLE_SIZES = (44, 40, 36, 32, *_FONT_SIZES)  # below the title slide's own size, largest first
_PARAGRAPH_GAP = 10.0  # the masters' space before a paragraph
_TEXT_EM, _CODE_EM = 0.6, 0.62
# The example block: its font sizes, largest first, its line height in em, the text inset and
# the gap above it, in points; it takes at most this share of the body placeholder's height.
_CODE_SIZES = (16, 14, 12, 11, 10)
_CODE_LINE = 1.2
_CODE_INSET = 8.0
_CODE_GAP = 12.0
_CODE_SHARE = 0.6

_UNSAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')
# The mark the server puts on a list item of the practice slide (`drafting.slides_plan`); under
# a line ending with «:» the item is a second-level bullet.
_ITEM_MARK = "- "


class ExplanationSlide(BaseModel):
    """One explanation slide of a deck the model wrote: its own title, points and example."""

    title: Bullet
    points: list[Bullet] = Field(min_length=1)
    example: str | None = None  # a code block, shown verbatim in a monospace font


class PresentationPlan(BaseModel):
    """A deck from the materials has one explanation slide (`explanation`, `example`); a deck
    the model wrote has its own explanation slides (`slides`) and a last slide (`notice`) that
    says its content is not from the course."""

    title: Bullet
    subtitle: Bullet
    # A second line under the subtitle: a deck the model wrote says so on its first slide too.
    label: Bullet | None = None
    goals: list[Bullet] = Field(min_length=1)
    explanation: list[Bullet] = Field(default_factory=list)
    example: str | None = None  # a code block, shown verbatim in a monospace font
    practice: list[Bullet] = Field(min_length=1)
    slides: list[ExplanationSlide] = Field(default_factory=list)
    notice: list[Bullet] = Field(default_factory=list)

    @model_validator(mode="after")
    def _explained(self) -> "PresentationPlan":
        if not self.explanation and not self.slides:
            raise ValueError("a deck needs an explanation or explanation slides")
        return self


def file_name(topic: str, group: str | None) -> str:
    """`{topic}.pptx`, or `{topic}, {group}.pptx`; unsafe characters become one space and the
    topic is cut so the name before `.pptx` has at most 80 characters."""
    suffix = f", {group}" if group else ""
    safe = " ".join(_UNSAFE_NAME.sub(" ", topic).split())
    safe = safe[: NAME_CHARS - len(suffix)].rstrip() or "Презентация"
    return f"{safe}{suffix}.pptx"


def _example_lines(example: str) -> list[str]:
    """At most 8 lines of the example, each at most 100 characters, cut lines marked «…»."""
    lines = [
        line if len(line) <= EXAMPLE_LINE_CHARS else f"{line[:EXAMPLE_LINE_CHARS]}…"
        for line in example.splitlines()
    ]
    return lines if len(lines) <= EXAMPLE_LINES else [*lines[:EXAMPLE_LINES], "…"]


def _font_size(
    texts: Sequence[str],
    height: float = _BODY_HEIGHT,
    width: float = _BODY_WIDTH,
    sizes: Sequence[int] = _FONT_SIZES,
    gap: float = _PARAGRAPH_GAP,
    em: float = _TEXT_EM,
    line_spacing: float = 1.1,
    by_words: bool = False,
) -> int:
    """The largest of `sizes` at which the paragraphs fit `height` points of a placeholder
    `width` points wide (the body placeholder by default). `by_words` counts lines by a greedy
    wrap at word boundaries instead of by characters."""
    for size in sizes:
        line_height = size * line_spacing
        lines = 0
        for text in texts:
            per_line = max(1, int(width / (size * em)))
            if by_words:
                lines += _word_lines(text, per_line)
            else:
                lines += max(1, -(-len(text) // per_line))
        if lines * line_height + gap * len(texts) <= height:
            return size
    return sizes[-1]


def _word_lines(text: str, per_line: int) -> int:
    """Lines of a greedy wrap at word boundaries; a word longer than a line takes several."""
    lines, used = 1, 0
    for word in text.split():
        length = len(word)
        if used and used + 1 + length <= per_line:
            used += 1 + length
            continue
        if used:
            lines += 1
        lines += -(-length // per_line) - 1
        used = length % per_line or per_line
    return lines


def _code_size(lines: Sequence[str]) -> int:
    """The largest size at which every example line fits the width and the block its share."""
    longest = max(len(line) for line in lines)
    for size in _CODE_SIZES:
        fits_width = longest * size * _CODE_EM <= _BODY_WIDTH
        fits_height = _code_height(len(lines), size) <= _BODY_HEIGHT * _CODE_SHARE
        if fits_width and fits_height:
            return size
    return _CODE_SIZES[-1]


def _code_height(lines: int, size: int) -> float:
    return lines * size * _CODE_LINE + 2 * _CODE_INSET


def _style(layout: SlideLayout, idx: int) -> tuple[str, str | None]:
    """(colour, font) of the first level of a placeholder of a layout, as the template sets it."""
    (rpr,) = layout.placeholders.get(idx=idx)._element.xpath(
        "./p:txBody/a:lstStyle/a:lvl1pPr/a:defRPr"
    )
    fill = rpr.find(qn("a:solidFill"))
    color = fill.find(qn("a:srgbClr")) if fill is not None else None
    latin = rpr.find(qn("a:latin"))
    return (
        "" if color is None else color.get("val"),
        None if latin is None else latin.get("typeface"),
    )


def _levels(bullets: Sequence[str]) -> list[tuple[str, int]]:
    """(text, level) of each practice line: an item marked by the server right under a line
    ending with «:», or under another such item, is second-level; the mark is dropped (the
    bullet shows it)."""
    lines: list[tuple[str, int]] = []
    under = False
    for text in bullets:
        if text.startswith(_ITEM_MARK):
            lines.append((text.removeprefix(_ITEM_MARK), 1 if under else 0))
            continue
        lines.append((text, 0))
        under = text.endswith(":")
    return lines


def _fitted_size(layout: SlideLayout, shape, texts: Sequence[str]) -> int | None:
    """The largest size below the layout's own at which the paragraphs fit the placeholder as
    the layout draws it; None when the template's own size fits (or the layout sets none)."""
    rprs = layout.placeholders.get(idx=shape.placeholder_format.idx)._element.xpath(
        "./p:txBody/a:lstStyle/a:lvl1pPr/a:defRPr[@sz]"
    )
    if not rprs or not shape.width or not shape.height:
        return None
    own = int(rprs[0].get("sz")) // 100
    sizes = [own, *(size for size in _TITLE_SIZES if size < own)]
    size = _font_size(
        texts,
        Emu(shape.height).pt,
        Emu(shape.width).pt,
        sizes,
        0,
        _TITLE_EM,
        _TITLE_LINE,
        by_words=True,
    )
    return None if size == own else size


def _content_slide(deck, title: str):
    """A body slide with its title, fitted to the title placeholder: the model may write a
    title of two lines."""
    slide = deck.slides.add_slide(deck.slide_layouts.get_by_name(BODY_LAYOUT))
    run = slide.shapes.title.text_frame.paragraphs[0].add_run()
    run.text = title
    size = _fitted_size(slide.slide_layout, slide.shapes.title, [title])
    if size is not None:
        run.font.size = Pt(size)
    return slide


def _body_slide(
    deck,
    title: str,
    bullets: Sequence[str],
    *,
    links: Sequence[str] = (),
    link_color: str = "",
    nested: bool = False,
) -> None:
    slide = _content_slide(deck, title)
    frame = slide.placeholders[1].text_frame
    size = Pt(_font_size(bullets))
    lines = _levels(bullets) if nested else [(text, 0) for text in bullets]
    for index, (text, level) in enumerate(lines):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.level = level
        run = paragraph.add_run()
        run.text = text
        run.font.size = size
        if index < len(links):
            run.hyperlink.address = links[index]
            run.font.color.rgb = RGBColor.from_string(link_color)


def _example_slide(deck, title: str, bullets: Sequence[str], code: list[str], fill: str) -> None:
    """The points above, the example below: one text box in the monospace font with tight
    lines on a tinted background, the width of the body placeholder."""
    slide = _content_slide(deck, title)
    body = slide.placeholders[1]
    left, top, width, height = body.left, body.top, body.width, body.height
    code_size = _code_size(code)
    code_height = Pt(_code_height(len(code), code_size))
    code_top = top + height - code_height
    # Set all four: a placeholder that sets only its height loses the layout's position.
    body.left, body.top, body.width = left, top, width
    body.height = Emu(code_top - top - Pt(_CODE_GAP))
    margin = Emu(height).pt - _BODY_HEIGHT  # the same margin as on the other body slides
    points = Pt(_font_size(bullets, Emu(body.height).pt - margin))
    for index, text in enumerate(bullets):
        paragraph = body.text_frame.paragraphs[0] if index == 0 else body.text_frame.add_paragraph()
        run = paragraph.add_run()
        run.text = text
        run.font.size = points
    color, _ = _style(slide.slide_layout, 1)
    box = slide.shapes.add_textbox(left, code_top, width, code_height)
    box.fill.solid()
    box.fill.fore_color.rgb = RGBColor.from_string(fill)
    frame = box.text_frame
    frame.word_wrap = False
    frame.margin_left = frame.margin_right = Pt(_CODE_INSET * 1.5)
    frame.margin_top = frame.margin_bottom = Pt(_CODE_INSET)
    for index, line in enumerate(code):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.line_spacing = 1.0
        paragraph.space_before = paragraph.space_after = Pt(0)
        run = paragraph.add_run()
        run.text = line
        run.font.name = CODE_FONT
        run.font.size = Pt(code_size)
        if color:
            run.font.color.rgb = RGBColor.from_string(color)


def _title_slide(deck, title: str, subtitle: str, label: str | None = None) -> None:
    """The title and subtitle (and the label under it) in the colours and fonts of the content
    slides' title and body: the template's own title layout leaves them to the theme (black
    Aptos)."""
    layout = deck.slide_layouts.get_by_name(TITLE_LAYOUT)
    slide = deck.slides.add_slide(layout)
    content = deck.slide_layouts.get_by_name(BODY_LAYOUT)
    for idx, texts in ((0, [title]), (1, [subtitle, *([label] if label else [])])):
        color, font = _style(content, idx)
        shape = slide.placeholders[idx]
        # The placeholders keep the template's size when the text fits it, else the largest
        # smaller size that fits the placeholder as the layout draws it.
        size = _fitted_size(layout, shape, texts)
        for index, text in enumerate(texts):
            paragraph = shape.text_frame.paragraphs[0] if index == 0 else None
            run = (paragraph or shape.text_frame.add_paragraph()).add_run()
            run.text = text
            run.font.name = font
            if color:
                run.font.color.rgb = RGBColor.from_string(color)
            if size is not None:
                run.font.size = Pt(size)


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

    Without sources the deck has no sources slide. A plan with explanation slides shows them
    in place of the one explanation slide, and its notice as the last content slide.
    """
    deck = Presentation(str(TEMPLATES_DIR / f"{template}.pptx"))
    deck.core_properties.title = plan.title
    _title_slide(deck, plan.title, plan.subtitle, plan.label)
    _body_slide(deck, "Цели", plan.goals)
    explained = [(slide.title, slide.points, slide.example) for slide in plan.slides]
    for title, points, example in explained or [
        (EXPLANATION_TITLE, plan.explanation, plan.example)
    ]:
        if example:
            _example_slide(deck, title, points, _example_lines(example), CODE_FILLS[template])
        else:
            _body_slide(deck, title, points)
    _body_slide(deck, PRACTICE_TITLE, plan.practice, nested=True)
    if plan.notice:
        _body_slide(deck, NOTICE_TITLE, plan.notice)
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
