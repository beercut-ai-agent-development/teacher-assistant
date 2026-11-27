"""Teaching schedule, scoped to the courses a teacher can access."""

import sqlite3
from datetime import date, datetime, time, timedelta

from pydantic import BaseModel

from app.access import AccessService
from app.clock import TZ
from app.demo.flags import get_demo_flag


class SourceUnavailable(Exception):
    def __init__(self, source: str) -> None:
        super().__init__(source)
        self.source = source


class Lesson(BaseModel):
    id: str
    course_id: str
    course_title: str
    group_id: str
    starts_at: datetime
    ends_at: datetime
    kind: str
    topic: str
    room: str

    @property
    def duration_minutes(self) -> int:
        return int((self.ends_at - self.starts_at).total_seconds() // 60)


_SELECT = (
    "SELECT l.id, l.course_id, c.title AS course_title, l.group_id, l.starts_at, l.ends_at,"
    " l.kind, l.topic, l.room FROM lessons AS l JOIN courses AS c ON c.id = l.course_id"
)


def _iso(value: datetime) -> str:
    # Lesson times are stored with the +09:00 offset, so local ISO strings compare correctly.
    return value.astimezone(TZ).isoformat()


class ScheduleSource:
    def __init__(self, conn: sqlite3.Connection, access: AccessService) -> None:
        self._conn = conn
        self._access = access

    def get_lessons(
        self,
        *,
        teacher_id: str,
        date_from: date,
        date_to: date,
        course_id: str | None = None,
        group_id: str | None = None,
    ) -> list[Lesson]:
        start = datetime.combine(date_from, time(), TZ)
        end = datetime.combine(date_to + timedelta(days=1), time(), TZ)
        return self._query(
            teacher_id,
            ["l.starts_at >= ?", "l.starts_at < ?"],
            [_iso(start), _iso(end)],
            course_id,
            group_id,
        )

    def next_lesson(
        self,
        *,
        teacher_id: str,
        after: datetime,
        course_id: str | None = None,
        group_id: str | None = None,
    ) -> Lesson | None:
        lessons = self._query(
            teacher_id, ["l.starts_at > ?"], [_iso(after)], course_id, group_id, limit=1
        )
        return lessons[0] if lessons else None

    def _query(
        self,
        teacher_id: str,
        conditions: list[str],
        params: list[object],
        course_id: str | None,
        group_id: str | None,
        limit: int | None = None,
    ) -> list[Lesson]:
        if get_demo_flag(self._conn, "schedule_down"):
            raise SourceUnavailable("schedule")
        course_ids = self._access.accessible_course_ids(teacher_id)
        if course_id is not None:
            course_ids = [c for c in course_ids if c == course_id]
        if not course_ids:
            return []
        conditions = [*conditions, f"l.course_id IN ({', '.join('?' * len(course_ids))})"]
        params = [*params, *course_ids]
        if group_id is not None:
            conditions.append("l.group_id = ?")
            params.append(group_id)
        sql = f"{_SELECT} WHERE {' AND '.join(conditions)} ORDER BY l.starts_at, l.id"
        if limit is not None:
            sql += f" LIMIT {int(limit)}"
        rows = self._conn.execute(sql, params).fetchall()
        return [Lesson(**dict(row)) for row in rows]
