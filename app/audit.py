"""Audit journal: identifiers and statuses only, never free text."""

import re
import sqlite3
from datetime import datetime
from typing import Literal, get_args

from pydantic import BaseModel

from app.clock import Clock
from app.db.connection import write_transaction

AuditStatus = Literal["ok", "error", "denied", "rejected", "unavailable"]
_STATUSES = frozenset(get_args(AuditStatus))

_DETAIL_CODE_RE = re.compile(r"^[a-z0-9_]{1,64}$")
_IDENT_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")


class AuditRecord(BaseModel):
    id: int
    ts: datetime
    request_id: str
    trace_id: str
    teacher_id: str | None
    tool: str
    status: str
    detail_code: str | None


def _check(name: str, value: str, pattern: re.Pattern[str]) -> None:
    if not pattern.fullmatch(value):
        raise ValueError(f"invalid audit {name}")


class AuditLog:
    def __init__(self, conn: sqlite3.Connection, clock: Clock) -> None:
        self._conn = conn
        self._clock = clock

    def record(
        self,
        *,
        request_id: str,
        trace_id: str,
        teacher_id: str | None,
        tool: str,
        status: AuditStatus,
        detail_code: str | None = None,
    ) -> None:
        _check("request_id", request_id, _IDENT_RE)
        _check("trace_id", trace_id, _IDENT_RE)
        _check("tool", tool, _IDENT_RE)
        if teacher_id is not None:
            _check("teacher_id", teacher_id, _IDENT_RE)
        if status not in _STATUSES:
            raise ValueError("invalid audit status")
        if detail_code is not None:
            _check("detail_code", detail_code, _DETAIL_CODE_RE)
        # Its own transaction (committed, or rolled back on failure), or a savepoint in a caller's.
        with write_transaction(self._conn):
            self._conn.execute(
                "INSERT INTO audit_log"
                " (ts, request_id, trace_id, teacher_id, tool, status, detail_code)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    self._clock.now().isoformat(),
                    request_id,
                    trace_id,
                    teacher_id,
                    tool,
                    status,
                    detail_code,
                ),
            )

    def list(self, limit: int = 100) -> list[AuditRecord]:
        rows = self._conn.execute(
            "SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (max(limit, 1),)
        ).fetchall()
        return [AuditRecord(**dict(row)) for row in rows]
