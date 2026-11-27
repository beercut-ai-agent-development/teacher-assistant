"""The teaching schedule, read directly."""

from typing import Literal

from fastapi import APIRouter

from app.api.deps import Deps, TeacherId
from app.api.schemas import LessonsResponse
from app.clock import resolve_period

router = APIRouter()


@router.get("/schedule")
def get_schedule(
    deps: Deps,
    teacher_id: TeacherId,
    period: Literal["today", "tomorrow", "week", "next"] = "today",
    course_id: str | None = None,
    group_id: str | None = None,
) -> LessonsResponse:
    now = deps.clock.now()
    if period == "next":
        lesson = deps.schedule.next_lesson(
            teacher_id=teacher_id, after=now, course_id=course_id, group_id=group_id
        )
        return LessonsResponse(lessons=[] if lesson is None else [lesson])
    date_from, date_to = resolve_period(period, now)
    lessons = deps.schedule.get_lessons(
        teacher_id=teacher_id,
        date_from=date_from,
        date_to=date_to,
        course_id=course_id,
        group_id=group_id,
    )
    return LessonsResponse(lessons=lessons)
