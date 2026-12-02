"""Files the assistant generated for a teacher (slides and the like), one owner each."""

import sqlite3
from datetime import datetime

from pydantic import BaseModel

from app.clock import Clock
from app.db.connection import write_transaction
from app.ids import new_id


class StoredFile(BaseModel):
    id: str
    name: str
    kind: str
    size: int
    course_id: str
    created_at: datetime


class StoredFileContent(StoredFile):
    content: bytes


class FileNotFound(Exception):
    pass


_COLUMNS = "id, name, kind, length(content) AS size, course_id, created_at"


class FileStore:
    """Every write runs in `write_transaction`: its own commit, or a savepoint in a caller's."""

    def __init__(self, conn: sqlite3.Connection, clock: Clock) -> None:
        self._conn = conn
        self._clock = clock

    def create(
        self, *, teacher_id: str, course_id: str, name: str, kind: str, content: bytes
    ) -> StoredFile:
        file_id = new_id("file")
        with write_transaction(self._conn):
            self._conn.execute(
                "INSERT INTO files (id, teacher_id, course_id, name, kind, content, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    file_id,
                    teacher_id,
                    course_id,
                    name,
                    kind,
                    content,
                    self._clock.now().isoformat(),
                ),
            )
        row = self._conn.execute(
            f"SELECT {_COLUMNS} FROM files WHERE id = ?", (file_id,)
        ).fetchone()
        return StoredFile(**dict(row))

    def get(self, *, file_id: str, teacher_id: str) -> StoredFileContent:
        row = self._conn.execute(
            f"SELECT {_COLUMNS}, content FROM files WHERE id = ? AND teacher_id = ?",
            (file_id, teacher_id),
        ).fetchone()
        if row is None:
            raise FileNotFound(file_id)
        return StoredFileContent(**dict(row))

    def list(self, *, teacher_id: str) -> list[StoredFile]:
        rows = self._conn.execute(
            f"SELECT {_COLUMNS} FROM files WHERE teacher_id = ?"
            " ORDER BY created_at DESC, rowid DESC",
            (teacher_id,),
        ).fetchall()
        return [StoredFile(**dict(row)) for row in rows]
