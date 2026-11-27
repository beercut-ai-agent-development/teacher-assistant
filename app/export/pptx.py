from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlencode

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Pt
from pydantic import BaseModel, Field, StringConstraints

TemplateName = Literal["sage", "midnight"]
TEMPLATES_DIR = Path(__file__).with_name("templates")
LINK_COLORS = {"sage": "185C42", "midnight": "86DCFA"}

Bullet = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=90)]


class PresentationPlan(BaseModel):
    goals: list[Bullet] = Field(min_length=1, max_length=6)
    explanation: list[Bullet] = Field(min_length=1, max_length=5)
    example: Bullet
    practice: list[Bullet] = Field(min_length=1, max_length=6)
    source_anchors: list[str] = Field(min_length=1, max_length=6)


def render_presentation(
    plan: PresentationPlan,
    sources: list[tuple[str, str]],
    origin: str,
    template: TemplateName = "sage",
) -> bytes:
    link_color = LINK_COLORS[template]
    deck = Presentation(TEMPLATES_DIR / f"{template}.pptx")
    deck.core_properties.title = "Материалы занятия"
    layout = deck.slide_layouts.get_by_name("Title and Body")
    for title, bullets in (
        ("Цели", plan.goals),
        ("Объяснение с примером", [*plan.explanation, plan.example]),
        ("Практическое задание", plan.practice),
        ("Источники", [label for _, label in sources]),
    ):
        slide = deck.slides.add_slide(layout)
        slide.shapes.title.text = title
        frame = slide.placeholders[1].text_frame
        for index, text in enumerate(bullets):
            paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
            run = paragraph.add_run()
            run.text = text
            if title == "Объяснение с примером" and index == len(bullets) - 1:
                run.font.name = "Courier New"
                run.font.size = Pt(18)
            if title == "Источники":
                anchor = sources[index][0]
                run.hyperlink.address = f"{origin}/api/sources?{urlencode({'anchor': anchor})}"
                run.font.color.rgb = RGBColor.from_string(link_color)
    output = BytesIO()
    deck.save(output)
    return output.getvalue()
