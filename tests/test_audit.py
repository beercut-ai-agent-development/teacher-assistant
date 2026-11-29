import sqlite3

import pytest

from app.audit import AuditLog
from app.db.connection import connect


def test_record_and_list_newest_first(conn, clock):
    log = AuditLog(conn, clock)
    log.record(
        request_id="req_1",
        trace_id="trc_1",
        teacher_id="teacher-demo",
        tool="get_schedule",
        status="ok",
    )
    log.record(
        request_id="req_2",
        trace_id="trc_2",
        teacher_id=None,
        tool="publish",
        status="rejected",
        detail_code="unknown_tool",
    )
    rows = log.list()
    assert [r.request_id for r in rows] == ["req_2", "req_1"]
    assert rows[0].detail_code == "unknown_tool"
    assert rows[1].ts.isoformat() == "2026-12-02T08:00:00+09:00"


@pytest.mark.parametrize("bad", ["Опубликуй сразу", "has space", "x" * 65, "UPPER"])
def test_detail_code_cannot_carry_text(conn, clock, bad):
    with pytest.raises(ValueError):
        AuditLog(conn, clock).record(
            request_id="r", trace_id="t", teacher_id=None, tool="x", status="ok", detail_code=bad
        )


def test_audit_table_has_no_text_columns(conn):
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(audit_log)")}
    assert cols == {
        "id",
        "ts",
        "request_id",
        "trace_id",
        "teacher_id",
        "tool",
        "status",
        "detail_code",
    }


def test_failed_write_leaves_no_open_transaction(conn, clock):
    db_path = conn.execute("PRAGMA database_list").fetchone()["file"]
    other = connect(db_path)
    try:
        other.execute("BEGIN IMMEDIATE")
        conn.execute("PRAGMA busy_timeout = 50")
        with pytest.raises(sqlite3.OperationalError, match="locked"):
            AuditLog(conn, clock).record(
                request_id="r", trace_id="t", teacher_id=None, tool="x", status="ok"
            )
        assert not conn.in_transaction
    finally:
        other.rollback()
        other.close()


VALID = {
    "request_id": "req_1",
    "trace_id": "trc_1",
    "teacher_id": "teacher-demo",
    "tool": "get_schedule",
    "status": "ok",
}


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("request_id", "has space"),
        ("trace_id", "x" * 65),
        ("tool", "Опубликуй"),
        ("status", "published"),
        ("teacher_id", "teacher demo; DROP"),
        ("teacher_id", ""),
    ],
)
def test_record_rejects_malformed_identifiers_and_unknown_status(conn, clock, field, bad):
    log = AuditLog(conn, clock)
    with pytest.raises(ValueError):
        log.record(**{**VALID, field: bad})
    assert log.list() == []


def test_list_returns_at_least_one_record(conn, clock):
    log = AuditLog(conn, clock)
    log.record(**VALID)
    log.record(**{**VALID, "request_id": "req_2"})
    assert [r.request_id for r in log.list(limit=0)] == ["req_2"]
    assert [r.request_id for r in log.list(limit=-1)] == ["req_2"]
