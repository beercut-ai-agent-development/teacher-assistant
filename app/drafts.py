"""Versioned drafts: every content change creates a new immutable version."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from datetime import datetime
from enum import StrEnum
from typing import Final, cast

from pydantic import BaseModel, TypeAdapter

from app.access import AccessService
from app.clock import TZ, Clock
from app.ids import new_id
from app.sources.materials import SourceRef


class DraftKind(StrEnum):
    ASSIGNMENT = "assignment"
    ANNOUNCEMENT = "announcement"
    LESSON_PLAN = "lesson_plan"
    FEEDBACK = "feedback"


PUBLISHABLE_KINDS = frozenset({DraftKind.ASSIGNMENT, DraftKind.ANNOUNCEMENT})

UNSET: Final = object()
"""Sentinel for `DraftService.update`: leave this field unchanged."""

_SOURCES = TypeAdapter(list[SourceRef])


class DraftVersion(BaseModel):
    draft_id: str
    version: int
    group_id: str | None
    title: str
    body: str
    deadline: datetime | None
    sources: list[SourceRef]
    content_hash: str
    created_at: datetime


class Draft(BaseModel):
    id: str
    teacher_id: str
    course_id: str
    kind: DraftKind
    current: DraftVersion
    created_at: datetime
    updated_at: datetime


class DraftNotFound(Exception):
    pass


class UnknownGroup(ValueError):
    """The group does not belong to the draft's course."""

    def __init__(self, course_id: str, group_id: str) -> None:
        super().__init__(f"group {group_id!r} does not belong to course {course_id!r}")
        self.course_id = course_id
        self.group_id = group_id


class TransactionAlreadyOpen(RuntimeError):
    """The connection already has an open transaction, so `BEGIN IMMEDIATE` cannot start."""


@contextmanager
def immediate_transaction(conn: sqlite3.Connection) -> Iterator[None]:
    """Run the block in one `BEGIN IMMEDIATE` transaction and always leave no transaction open.

    The write lock is taken up front, so concurrent writers on other connections serialize
    (waiting up to the connection's busy timeout) instead of interleaving their checks.
    The caller's open transaction is never committed or rolled back here: it is reported
    with `TransactionAlreadyOpen` instead.
    """
    if conn.in_transaction:
        raise TransactionAlreadyOpen(
            "connection already has an open transaction; commit or roll it back first"
        )
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield
        conn.commit()
    except BaseException:
        conn.rollback()
        raise


def _localize(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=TZ)
    return value.astimezone(TZ)


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat()


def compute_content_hash(
    *,
    kind: DraftKind,
    course_id: str,
    group_id: str | None,
    title: str,
    body: str,
    deadline: datetime | None,
) -> str:
    canonical = json.dumps(
        {
            "kind": str(kind),
            "course_id": course_id,
            "group_id": group_id,
            "title": title,
            "body": body,
            "deadline": _iso(_localize(deadline)),
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class DraftService:
    def __init__(self, conn: sqlite3.Connection, clock: Clock, access: AccessService) -> None:
        self._conn = conn
        self._clock = clock
        self._access = access

    def create(
        self,
        *,
        teacher_id: str,
        course_id: str,
        kind: DraftKind,
        title: str,
        body: str,
        group_id: str | None = None,
        deadline: datetime | None = None,
        sources: Sequence[SourceRef] = (),
    ) -> Draft:
        self._access.require_course(teacher_id, course_id)
        self._require_group(course_id, group_id)
        kind = DraftKind(kind)
        deadline = _localize(deadline)
        draft_id = new_id("drf")
        now = self._clock.now().isoformat()
        content_hash = compute_content_hash(
            kind=kind,
            course_id=course_id,
            group_id=group_id,
            title=title,
            body=body,
            deadline=deadline,
        )
        with immediate_transaction(self._conn):
            self._conn.execute(
                "INSERT INTO drafts (id, teacher_id, course_id, kind, current_version,"
                " created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
                (draft_id, teacher_id, course_id, str(kind), now, now),
            )
            self._insert_version(
                draft_id, 1, group_id, title, body, deadline, list(sources), content_hash, now
            )
        return self.get(draft_id=draft_id, teacher_id=teacher_id)

    def update(
        self,
        *,
        draft_id: str,
        teacher_id: str,
        title: str | None = None,
        body: str | None = None,
        group_id: str | None | object = UNSET,
        deadline: datetime | None | object = UNSET,
        sources: Sequence[SourceRef] | None = None,
    ) -> Draft:
        with immediate_transaction(self._conn):
            draft = self.get(draft_id=draft_id, teacher_id=teacher_id)
            cur = draft.current
            new_group = cur.group_id if group_id is UNSET else cast(str | None, group_id)
            new_deadline = (
                cur.deadline if deadline is UNSET else _localize(cast(datetime | None, deadline))
            )
            new_title = cur.title if title is None else title
            new_body = cur.body if body is None else body
            if new_group != cur.group_id:
                self._require_group(draft.course_id, new_group)
            new_sources = cur.sources if sources is None else list(sources)
            content_hash = compute_content_hash(
                kind=draft.kind,
                course_id=draft.course_id,
                group_id=new_group,
                title=new_title,
                body=new_body,
                deadline=new_deadline,
            )
            now = self._clock.now().isoformat()
            if content_hash != cur.content_hash:
                version = cur.version + 1
                self._insert_version(
                    draft_id,
                    version,
                    new_group,
                    new_title,
                    new_body,
                    new_deadline,
                    new_sources,
                    content_hash,
                    now,
                )
                self._conn.execute(
                    "UPDATE drafts SET current_version = ?, updated_at = ? WHERE id = ?",
                    (version, now, draft_id),
                )
                self._conn.execute(
                    "UPDATE publication_previews SET status = 'stale', resolved_at = ?"
                    " WHERE draft_id = ? AND status = 'pending'",
                    (now, draft_id),
                )
            elif sources is not None:
                self._conn.execute(
                    "UPDATE draft_versions SET sources_json = ? WHERE draft_id = ? AND version = ?",
                    (_SOURCES.dump_json(new_sources).decode("utf-8"), draft_id, cur.version),
                )
                self._conn.execute("UPDATE drafts SET updated_at = ? WHERE id = ?", (now, draft_id))
        return self.get(draft_id=draft_id, teacher_id=teacher_id)

    def get(self, *, draft_id: str, teacher_id: str) -> Draft:
        row = self._conn.execute(
            "SELECT * FROM drafts WHERE id = ? AND teacher_id = ?", (draft_id, teacher_id)
        ).fetchone()
        if row is None:
            raise DraftNotFound(draft_id)
        return self._to_draft(row)

    def get_version(self, *, draft_id: str, version: int) -> DraftVersion:
        row = self._conn.execute(
            "SELECT * FROM draft_versions WHERE draft_id = ? AND version = ?", (draft_id, version)
        ).fetchone()
        if row is None:
            raise DraftNotFound(draft_id)
        return DraftVersion(
            draft_id=row["draft_id"],
            version=row["version"],
            group_id=row["group_id"],
            title=row["title"],
            body=row["body"],
            deadline=row["deadline"],
            sources=_SOURCES.validate_json(row["sources_json"]),
            content_hash=row["content_hash"],
            created_at=row["created_at"],
        )

    def versions(self, *, draft_id: str, teacher_id: str) -> list[DraftVersion]:
        """Every version of the teacher's draft, newest first; `DraftNotFound` for another's."""
        draft = self.get(draft_id=draft_id, teacher_id=teacher_id)
        return [
            self.get_version(draft_id=draft_id, version=version)
            for version in range(draft.current.version, 0, -1)
        ]

    def list(self, *, teacher_id: str, kind: DraftKind | None = None) -> list[Draft]:
        query = "SELECT * FROM drafts WHERE teacher_id = ?"
        params: list[str] = [teacher_id]
        if kind is not None:
            query += " AND kind = ?"
            params.append(str(kind))
        query += " ORDER BY created_at DESC, rowid DESC"
        return [self._to_draft(row) for row in self._conn.execute(query, params).fetchall()]

    def _to_draft(self, row: sqlite3.Row) -> Draft:
        return Draft(
            id=row["id"],
            teacher_id=row["teacher_id"],
            course_id=row["course_id"],
            kind=row["kind"],
            current=self.get_version(draft_id=row["id"], version=row["current_version"]),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def _require_group(self, course_id: str, group_id: str | None) -> None:
        if group_id is None:
            return
        row = self._conn.execute(
            "SELECT 1 FROM course_groups WHERE course_id = ? AND group_id = ?",
            (course_id, group_id),
        ).fetchone()
        if row is None:
            raise UnknownGroup(course_id, group_id)

    def _insert_version(
        self,
        draft_id: str,
        version: int,
        group_id: str | None,
        title: str,
        body: str,
        deadline: datetime | None,
        sources: list[SourceRef],
        content_hash: str,
        created_at: str,
    ) -> None:
        self._conn.execute(
            "INSERT INTO draft_versions (draft_id, version, group_id, title, body, deadline,"
            " sources_json, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                draft_id,
                version,
                group_id,
                title,
                body,
                _iso(deadline),
                _SOURCES.dump_json(sources).decode("utf-8"),
                content_hash,
                created_at,
            ),
        )
