"""Uploaded student works: UTF-8 text kept as the teacher sent it, one owner each."""

import sqlite3
from datetime import datetime

from pydantic import BaseModel

from app.clock import Clock
from app.ids import new_id


class SubmissionInfo(BaseModel):
    id: str
    name: str
    size: int
    created_at: datetime


class Submission(SubmissionInfo):
    text: str


class SubmissionNotFound(Exception):
    pass


class SubmissionStore:
    """Every write commits before returning (`with conn`), so no transaction is left open."""

    def __init__(self, conn: sqlite3.Connection, clock: Clock) -> None:
        self._conn = conn
        self._clock = clock

    def create(self, *, teacher_id: str, name: str, text: str) -> Submission:
        submission_id = new_id("sub")
        with self._conn:
            self._conn.execute(
                "INSERT INTO submissions (id, teacher_id, name, text, created_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (submission_id, teacher_id, name, text, self._clock.now().isoformat()),
            )
        return self.get(submission_id=submission_id, teacher_id=teacher_id)

    def get(self, *, submission_id: str, teacher_id: str) -> Submission:
        row = self._conn.execute(
            "SELECT id, name, text, created_at FROM submissions WHERE id = ? AND teacher_id = ?",
            (submission_id, teacher_id),
        ).fetchone()
        if row is None:
            raise SubmissionNotFound(submission_id)
        return Submission(size=len(row["text"].encode("utf-8")), **dict(row))

    def list(self, *, teacher_id: str) -> list[SubmissionInfo]:
        rows = self._conn.execute(
            "SELECT id, name, text, created_at FROM submissions WHERE teacher_id = ?"
            " ORDER BY created_at DESC, rowid DESC",
            (teacher_id,),
        ).fetchall()
        return [
            SubmissionInfo(
                id=row["id"],
                name=row["name"],
                size=len(row["text"].encode("utf-8")),
                created_at=row["created_at"],
            )
            for row in rows
        ]
