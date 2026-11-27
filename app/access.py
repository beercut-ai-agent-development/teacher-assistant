"""Course access rights of teachers."""

import sqlite3


class AccessDenied(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class AccessService:
    def __init__(self, conn: sqlite3.Connection) -> None:
        self._conn = conn

    def accessible_course_ids(self, teacher_id: str) -> list[str]:
        rows = self._conn.execute(
            "SELECT course_id FROM teacher_courses WHERE teacher_id = ? ORDER BY course_id",
            (teacher_id,),
        ).fetchall()
        return [row["course_id"] for row in rows]

    def require_course(self, teacher_id: str, course_id: str) -> None:
        if self._grant(teacher_id, course_id) is None:
            raise AccessDenied("course_forbidden")

    def require_publish(self, teacher_id: str, course_id: str) -> None:
        grant = self._grant(teacher_id, course_id)
        if grant is None:
            raise AccessDenied("course_forbidden")
        if not grant["can_publish"]:
            raise AccessDenied("publish_forbidden")

    def _grant(self, teacher_id: str, course_id: str) -> sqlite3.Row | None:
        return self._conn.execute(
            "SELECT can_publish FROM teacher_courses WHERE teacher_id = ? AND course_id = ?",
            (teacher_id, course_id),
        ).fetchone()
