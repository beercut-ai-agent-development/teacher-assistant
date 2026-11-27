from datetime import date, datetime

import pytest

from app.access import AccessService
from app.clock import TZ
from app.demo.flags import set_demo_flag
from app.sources.schedule import ScheduleSource, SourceUnavailable


def test_today_has_two_lessons_in_order(conn):  # S1
    src = ScheduleSource(conn, AccessService(conn))
    a, b = src.get_lessons(
        teacher_id="teacher-demo", date_from=date(2026, 12, 2), date_to=date(2026, 12, 2)
    )
    assert (a.starts_at.strftime("%H:%M"), a.course_title, a.group_id, a.room) == (
        "09:00",
        "Базы данных",
        "ИС-21",
        "А-305",
    )
    assert (b.starts_at.strftime("%H:%M"), b.course_title, b.group_id, b.room) == (
        "11:00",
        "Анализ данных",
        "ПИ-22",
        "Б-204",
    )
    assert a.duration_minutes == 90 and a.kind == "практика" and a.topic == "SQL JOIN"


def test_week_and_filters(conn):
    src = ScheduleSource(conn, AccessService(conn))
    week = dict(teacher_id="teacher-demo", date_from=date(2026, 12, 2), date_to=date(2026, 12, 8))
    assert [lesson.id for lesson in src.get_lessons(**week)] == ["lesson-1", "lesson-2", "lesson-3"]
    assert [lesson.id for lesson in src.get_lessons(**week, group_id="ИС-21")] == [
        "lesson-1",
        "lesson-3",
    ]
    assert [lesson.id for lesson in src.get_lessons(**week, course_id="da")] == ["lesson-2"]


def test_empty_day_and_guest_scope(conn):
    src = ScheduleSource(conn, AccessService(conn))
    assert (
        src.get_lessons(
            teacher_id="teacher-demo", date_from=date(2026, 12, 3), date_to=date(2026, 12, 3)
        )
        == []
    )
    guest = src.get_lessons(
        teacher_id="teacher-guest", date_from=date(2026, 12, 2), date_to=date(2026, 12, 8)
    )
    assert [lesson.id for lesson in guest] == ["lesson-2"]


def test_next_lesson(conn, clock):
    src = ScheduleSource(conn, AccessService(conn))
    assert src.next_lesson(teacher_id="teacher-demo", after=clock.now(), course_id="db").id == (
        "lesson-1"
    )
    noon = datetime(2026, 12, 2, 12, 0, tzinfo=TZ)
    assert src.next_lesson(teacher_id="teacher-demo", after=noon, course_id="db").id == "lesson-3"
    later = datetime(2026, 12, 5, tzinfo=TZ)
    assert src.next_lesson(teacher_id="teacher-demo", after=later) is None


def test_schedule_down_raises(conn):
    set_demo_flag(conn, "schedule_down", True)
    with pytest.raises(SourceUnavailable) as e:
        ScheduleSource(conn, AccessService(conn)).get_lessons(
            teacher_id="teacher-demo", date_from=date(2026, 12, 2), date_to=date(2026, 12, 2)
        )
    assert e.value.source == "schedule"
