"""Publication state machine: prepare a preview, then publish only the exact confirmed version.

`PublicationService.confirm` is the only code that inserts into `publications`.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel

from app.access import AccessService
from app.clock import Clock
from app.db.connection import immediate_transaction
from app.drafts import PUBLISHABLE_KINDS, DraftKind, DraftService, DraftVersion
from app.ids import new_id


class PreviewStatus(StrEnum):
    PENDING = "pending"
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"
    STALE = "stale"


class PublicationPreview(BaseModel):
    id: str
    draft_id: str
    version: int
    content_hash: str
    teacher_id: str
    status: PreviewStatus
    kind: DraftKind
    course_id: str
    course_title: str
    group_id: str
    title: str
    body: str
    deadline: datetime | None
    created_at: datetime


class Publication(BaseModel):
    id: str
    preview_id: str
    draft_id: str
    version: int
    kind: DraftKind
    course_id: str
    group_id: str
    title: str
    body: str
    deadline: datetime | None
    teacher_id: str
    published_at: datetime


class ConfirmResult(BaseModel):
    publication: Publication
    created: bool


class PublicationError(Exception):
    def __init__(self, code: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.details: dict[str, Any] = details or {}


class PublicationService:
    def __init__(
        self, conn: sqlite3.Connection, clock: Clock, access: AccessService, drafts: DraftService
    ) -> None:
        self._conn = conn
        self._clock = clock
        self._access = access
        self._drafts = drafts

    def prepare(self, *, draft_id: str, teacher_id: str) -> PublicationPreview:
        with immediate_transaction(self._conn):
            draft = self._drafts.get(draft_id=draft_id, teacher_id=teacher_id)
            self._access.require_publish(teacher_id, draft.course_id)
            current = draft.current
            if draft.kind not in PUBLISHABLE_KINDS:
                raise PublicationError("not_publishable")
            if current.group_id is None:
                raise PublicationError("group_required")
            if current.deadline is None:
                if draft.kind == DraftKind.ASSIGNMENT:
                    raise PublicationError("deadline_required")
            elif current.deadline <= self._clock.now():
                raise PublicationError("deadline_in_past")
            existing = self._publication_for_version(draft_id, current.version)
            if existing is not None:
                raise PublicationError("already_published", {"publication_id": existing.id})
            now = self._clock.now().isoformat()
            self._conn.execute(
                "UPDATE publication_previews SET status = 'stale', resolved_at = ?"
                " WHERE draft_id = ? AND status = 'pending'",
                (now, draft_id),
            )
            preview_id = new_id("prv")
            self._conn.execute(
                "INSERT INTO publication_previews"
                " (id, draft_id, version, content_hash, teacher_id, status, created_at)"
                " VALUES (?, ?, ?, ?, ?, 'pending', ?)",
                (preview_id, draft_id, current.version, current.content_hash, teacher_id, now),
            )
        return self.get_preview(preview_id=preview_id, teacher_id=teacher_id)

    def confirm(self, *, preview_id: str, teacher_id: str) -> ConfirmResult:
        # A stale confirmation must persist the `stale` mark, so the error is raised only
        # after the transaction has committed.
        error: PublicationError | None = None
        with immediate_transaction(self._conn):
            preview = self._preview_row(preview_id, teacher_id)
            draft = self._conn.execute(
                "SELECT kind, course_id, current_version FROM drafts WHERE id = ?",
                (preview["draft_id"],),
            ).fetchone()
            self._access.require_publish(teacher_id, draft["course_id"])
            status = PreviewStatus(preview["status"])
            if status == PreviewStatus.CONFIRMED:
                return ConfirmResult(publication=self._publication_for(preview), created=False)
            current = self._drafts.get_version(
                draft_id=preview["draft_id"], version=draft["current_version"]
            )
            mismatch = (
                preview["version"] != current.version
                or preview["content_hash"] != current.content_hash
            )
            if status == PreviewStatus.PENDING and mismatch:
                self._set_status(preview_id, PreviewStatus.STALE)
                status = PreviewStatus.STALE
            if status != PreviewStatus.PENDING:
                error = PublicationError(
                    "stale_confirmation",
                    {
                        "draft_id": preview["draft_id"],
                        "current_version": current.version,
                        "preview_status": str(status),
                    },
                )
            elif current.deadline is not None and current.deadline <= self._clock.now():
                # The preview stays pending: a new deadline makes it stale in the usual way.
                error = PublicationError("deadline_in_past")
            else:
                result = self._publish(preview, draft, current, teacher_id)
        if error is not None:
            raise error
        return result

    def cancel(self, *, preview_id: str, teacher_id: str) -> PublicationPreview:
        with immediate_transaction(self._conn):
            preview = self._preview_row(preview_id, teacher_id)
            status = PreviewStatus(preview["status"])
            if status == PreviewStatus.CONFIRMED:
                raise PublicationError(
                    "already_published", {"publication_id": self._publication_for(preview).id}
                )
            if status == PreviewStatus.PENDING:
                self._set_status(preview_id, PreviewStatus.CANCELLED)
        return self.get_preview(preview_id=preview_id, teacher_id=teacher_id)

    def get_preview(self, *, preview_id: str, teacher_id: str) -> PublicationPreview:
        preview = self._preview_row(preview_id, teacher_id)
        draft = self._conn.execute(
            "SELECT d.kind, d.course_id, c.title AS course_title FROM drafts AS d"
            " JOIN courses AS c ON c.id = d.course_id WHERE d.id = ?",
            (preview["draft_id"],),
        ).fetchone()
        version = self._drafts.get_version(draft_id=preview["draft_id"], version=preview["version"])
        return PublicationPreview(
            id=preview["id"],
            draft_id=preview["draft_id"],
            version=preview["version"],
            content_hash=preview["content_hash"],
            teacher_id=preview["teacher_id"],
            status=preview["status"],
            kind=draft["kind"],
            course_id=draft["course_id"],
            course_title=draft["course_title"],
            group_id=version.group_id,
            title=version.title,
            body=version.body,
            deadline=version.deadline,
            created_at=preview["created_at"],
        )

    def list_publications(
        self, *, teacher_id: str, course_id: str | None = None
    ) -> list[Publication]:
        course_ids = self._access.accessible_course_ids(teacher_id)
        if course_id is not None:
            course_ids = [c for c in course_ids if c == course_id]
        if not course_ids:
            return []
        placeholders = ", ".join("?" * len(course_ids))
        rows = self._conn.execute(
            f"SELECT * FROM publications WHERE course_id IN ({placeholders})"
            " ORDER BY published_at, rowid",
            course_ids,
        ).fetchall()
        return [Publication(**dict(row)) for row in rows]

    def count_publications(self) -> int:
        return self._conn.execute("SELECT COUNT(*) FROM publications").fetchone()[0]

    def _publish(
        self, preview: sqlite3.Row, draft: sqlite3.Row, version: DraftVersion, teacher_id: str
    ) -> ConfirmResult:
        publication_id = new_id("pub")
        try:
            self._conn.execute(
                "INSERT INTO publications (id, preview_id, draft_id, version, kind, course_id,"
                " group_id, title, body, deadline, teacher_id, published_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    publication_id,
                    preview["id"],
                    preview["draft_id"],
                    version.version,
                    draft["kind"],
                    draft["course_id"],
                    version.group_id,
                    version.title,
                    version.body,
                    None if version.deadline is None else version.deadline.isoformat(),
                    teacher_id,
                    self._clock.now().isoformat(),
                ),
            )
        except sqlite3.IntegrityError:
            existing = self._publication_for(preview)
            if existing is None:
                raise
            if existing.preview_id != preview["id"]:
                self._set_status(preview["id"], PreviewStatus.STALE)
            return ConfirmResult(publication=existing, created=False)
        self._set_status(preview["id"], PreviewStatus.CONFIRMED)
        return ConfirmResult(publication=self._publication_by_id(publication_id), created=True)

    def _preview_row(self, preview_id: str, teacher_id: str) -> sqlite3.Row:
        row = self._conn.execute(
            "SELECT * FROM publication_previews WHERE id = ? AND teacher_id = ?",
            (preview_id, teacher_id),
        ).fetchone()
        if row is None:
            raise PublicationError("preview_not_found")
        return row

    def _set_status(self, preview_id: str, status: PreviewStatus) -> None:
        self._conn.execute(
            "UPDATE publication_previews SET status = ?, resolved_at = ? WHERE id = ?",
            (str(status), self._clock.now().isoformat(), preview_id),
        )

    def _publication_for(self, preview: sqlite3.Row) -> Publication | None:
        """The publication of this preview, or of its (draft, version) pair."""
        row = self._conn.execute(
            "SELECT * FROM publications WHERE preview_id = ? OR (draft_id = ? AND version = ?)"
            " ORDER BY preview_id = ? DESC LIMIT 1",
            (preview["id"], preview["draft_id"], preview["version"], preview["id"]),
        ).fetchone()
        return None if row is None else Publication(**dict(row))

    def _publication_by_id(self, publication_id: str) -> Publication:
        row = self._conn.execute(
            "SELECT * FROM publications WHERE id = ?", (publication_id,)
        ).fetchone()
        return Publication(**dict(row))

    def _publication_for_version(self, draft_id: str, version: int) -> Publication | None:
        row = self._conn.execute(
            "SELECT * FROM publications WHERE draft_id = ? AND version = ?", (draft_id, version)
        ).fetchone()
        return None if row is None else Publication(**dict(row))
