"""Writers wait for the SQLite write lock instead of failing at once, and a lock held past
the whole busy timeout answers a retryable 503, not «Внутренняя ошибка сервера».

Where a thread must be "still waiting", the lock is held until the test releases it and the
waiting side gets a long busy timeout, so no assertion depends on the speed of the machine.
"""

import sqlite3
import threading
import time

import pytest

from app.db.connection import connect, write_transaction
from app.demo.flags import get_demo_flag, set_demo_flag
from app.demo.seed import PDF_CONFLICT, pdf_conflict_enabled, set_pdf_conflict
from app.sources.materials import MaterialsStore
from tests.helpers import chat, login, plan, said

LONG_TIMEOUT_MS = 30_000
SHORT_TIMEOUT_MS = 200
# A writer that cannot wait fails in well under this; one that waits is still blocked.
SETTLE_SECONDS = 0.3
NEW_MARKDOWN = "# Методичка\n\n## Новый раздел\nНовый текст."


def _db_path(conn):
    return conn.execute("PRAGMA database_list").fetchone()["file"]


def _put(conn, clock):
    return MaterialsStore(conn, clock).put_document(
        course_id="db", slug="metodichka", title="Методичка", kind="note", markdown=NEW_MARKDOWN
    )


def _markdown(conn):
    return MaterialsStore(conn, None).get_markdown("db", "metodichka")


def _in_thread(target):
    """Run `target` in a thread; return the thread and a dict with its result or error."""
    outcome = {}

    def run():
        try:
            outcome["result"] = target()
        except BaseException as exc:  # noqa: BLE001 - asserted by the test
            outcome["error"] = exc

    thread = threading.Thread(target=run)
    thread.start()
    return thread, outcome


@pytest.fixture
def writer(conn):
    """A fresh connection, as every request opens one: its FTS5 table is not yet loaded."""
    fresh = connect(_db_path(conn))
    yield fresh
    fresh.close()


@pytest.fixture
def holder(conn):
    """A second connection to the same file; the test takes and releases its write lock."""
    other = connect(_db_path(conn))
    yield other
    if other.in_transaction:
        other.rollback()
    other.close()


# --- step 1: the reproductions, at the store level ------------------------------------------


def test_put_document_waits_for_a_held_write_lock_and_then_saves(conn, clock, writer, holder):
    writer.execute(f"PRAGMA busy_timeout = {LONG_TIMEOUT_MS}")
    holder.execute("BEGIN IMMEDIATE")
    thread, outcome = _in_thread(lambda: _put(writer, clock))
    thread.join(SETTLE_SECONDS)
    # Before the fix it had already failed with `database is locked` (SQLITE_BUSY).
    assert thread.is_alive(), outcome.get("error")
    holder.rollback()
    thread.join()
    assert "error" not in outcome, outcome.get("error")
    assert _markdown(conn) == NEW_MARKDOWN


def test_put_document_gives_up_only_after_the_whole_busy_timeout(conn, clock, writer, holder):
    before = _markdown(conn)
    writer.execute(f"PRAGMA busy_timeout = {SHORT_TIMEOUT_MS}")
    holder.execute("BEGIN IMMEDIATE")
    started = time.monotonic()
    with pytest.raises(sqlite3.OperationalError) as caught:
        _put(writer, clock)
    elapsed = time.monotonic() - started
    assert caught.value.sqlite_errorname == "SQLITE_BUSY"
    # SQLite sleeps at least the timeout before giving up; before the fix it took ~0 ms.
    assert elapsed >= SHORT_TIMEOUT_MS / 1000 * 0.9
    assert not writer.in_transaction
    holder.rollback()
    assert _markdown(conn) == before


def test_put_document_survives_a_commit_made_while_it_runs(conn, clock, writer, holder):
    """Case (b): no other connection can commit inside the writer's transaction.

    The other connection tries to commit at every step of the writer's virtual machine while
    the writer has a transaction open. Before the fix such commits succeeded (the deferred
    transaction held no write lock yet), and one landing after the writer's first read makes
    the writer fail at once with SQLITE_BUSY_SNAPSHOT. Now the writer holds the write lock
    from its first statement, so every such commit is refused and the window is gone.
    """
    holder.execute("PRAGMA busy_timeout = 0")
    attempts = {"committed": 0, "refused": 0}

    def interfere():
        if writer.in_transaction:
            try:
                with holder:
                    holder.execute(
                        "INSERT INTO demo_flags (key, value) VALUES ('interfere', 'true')"
                        " ON CONFLICT(key) DO UPDATE SET value = excluded.value"
                    )
                attempts["committed"] += 1
            except sqlite3.OperationalError:
                attempts["refused"] += 1
        return 0

    writer.set_progress_handler(interfere, 1)
    try:
        _put(writer, clock)
    finally:
        writer.set_progress_handler(None, 1)
    assert _markdown(conn) == NEW_MARKDOWN
    assert attempts["refused"] > 0 and attempts["committed"] == 0


def test_delete_document_waits_for_the_busy_timeout(conn, clock, writer, holder):
    writer.execute(f"PRAGMA busy_timeout = {SHORT_TIMEOUT_MS}")
    holder.execute("BEGIN IMMEDIATE")
    started = time.monotonic()
    with pytest.raises(sqlite3.OperationalError):
        MaterialsStore(writer, clock).delete_document(course_id="db", slug="metodichka")
    assert time.monotonic() - started >= SHORT_TIMEOUT_MS / 1000 * 0.9
    assert not writer.in_transaction
    holder.rollback()
    assert _markdown(conn) is not None


def test_demo_conflict_switch_waits_for_a_held_write_lock(conn, clock, writer, holder):
    writer.execute(f"PRAGMA busy_timeout = {LONG_TIMEOUT_MS}")
    holder.execute("BEGIN IMMEDIATE")
    thread, outcome = _in_thread(lambda: set_pdf_conflict(writer, clock, True))
    thread.join(SETTLE_SECONDS)
    assert thread.is_alive(), outcome.get("error")
    holder.rollback()
    thread.join()
    assert "error" not in outcome, outcome.get("error")
    assert pdf_conflict_enabled(conn)
    assert MaterialsStore(conn, clock).get_document("db", PDF_CONFLICT["slug"]) is not None


# --- through the HTTP API, with two real connections ----------------------------------------


def _put_over_http(client, headers):
    return client.put(
        "/api/materials/db/metodichka", json={"markdown": NEW_MARKDOWN}, headers=headers
    )


def test_put_material_waits_for_the_lock_and_answers_200(api):
    client, _ = api(db_busy_timeout_ms=LONG_TIMEOUT_MS)
    headers = login(client)
    holder = connect(client.app.state.settings.db_path)
    holder.execute("BEGIN IMMEDIATE")
    try:
        thread, outcome = _in_thread(lambda: _put_over_http(client, headers))
        thread.join(SETTLE_SECONDS)
        assert thread.is_alive(), outcome.get("result") and outcome["result"].text
        holder.rollback()
        thread.join()
    finally:
        holder.close()
    response = outcome["result"]
    assert response.status_code == 200, response.text
    doc = client.get("/api/materials/db/metodichka", headers=headers).json()
    assert doc["markdown"] == NEW_MARKDOWN


def test_put_material_answers_503_when_the_lock_outlasts_the_busy_timeout(api, caplog):
    client, _ = api(db_busy_timeout_ms=SHORT_TIMEOUT_MS)
    headers = {**login(client), "X-Request-ID": "req-busy-1"}
    before = client.get("/api/materials/db/metodichka", headers=headers).json()
    holder = connect(client.app.state.settings.db_path)
    holder.execute("BEGIN IMMEDIATE")
    try:
        with caplog.at_level("WARNING", logger="app.api"):
            response = _put_over_http(client, headers)
    finally:
        holder.rollback()
        holder.close()
    assert response.status_code == 503
    error = response.json()["error"]
    assert error["code"] == "database_busy"
    assert error["message"] == (
        "Стенд сейчас занят другим запросом. Повторите через несколько секунд."
    )
    assert response.headers["X-Request-ID"] == "req-busy-1"
    # Nothing was half-written.
    assert client.get("/api/materials/db/metodichka", headers=headers).json() == before
    # The log names the class and the request, never the exception text.
    messages = [record.getMessage() for record in caplog.records]
    assert any("OperationalError" in m and "req-busy-1" in m for m in messages), messages
    assert not any("locked" in m for m in messages), messages


def test_other_operational_errors_stay_a_500(api, monkeypatch):
    client, _ = api()
    headers = login(client)

    def broken(self, **_):
        raise sqlite3.OperationalError("disk I/O error")

    monkeypatch.setattr(MaterialsStore, "put_document", broken)
    response = _put_over_http(client, headers)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"


# --- step 2: a chat turn holds no write transaction while it waits for the model -------------


def test_another_connection_can_write_while_a_turn_waits_for_the_model(api):
    writes = []

    def waiting_for_the_model(answer):
        def respond(messages, tools):
            other = sqlite3.connect(client.app.state.settings.db_path, timeout=0)
            try:
                with other:
                    other.execute("BEGIN IMMEDIATE")
                    other.execute(
                        "INSERT INTO demo_flags (key, value) VALUES ('probe', 'true')"
                        " ON CONFLICT(key) DO UPDATE SET value = excluded.value"
                    )
                writes.append("ok")
            finally:
                other.close()
            return answer

        return respond

    client, llm = api([waiting_for_the_model(plan()), waiting_for_the_model(said("Привет."))])
    headers = login(client)
    assert chat(client, headers, "Привет")["text"] == "Привет."
    assert writes == ["ok", "ok"] and len(llm.calls) == 2


# --- what the stores rely on stays: atomic alone, nested inside a caller's transaction ------


def test_a_failed_upsert_changes_nothing_and_leaves_no_transaction(conn, clock, monkeypatch):
    before = _markdown(conn)

    def fail(_text):
        raise RuntimeError("stemmer failed")

    monkeypatch.setattr("app.sources.materials.stem_tokens", fail)
    with pytest.raises(RuntimeError):
        _put(conn, clock)
    assert not conn.in_transaction
    assert _markdown(conn) == before


def test_a_nested_write_is_undone_alone_and_the_caller_commits(conn, clock):
    with write_transaction(conn):
        set_demo_flag(conn, "schedule_down", True)
        with pytest.raises(RuntimeError), write_transaction(conn):
            MaterialsStore(conn, clock).delete_document(course_id="db", slug="metodichka")
            raise RuntimeError("undo the nested block")
        assert conn.in_transaction  # the caller's transaction is still open
    assert not conn.in_transaction
    assert get_demo_flag(conn, "schedule_down")
    assert _markdown(conn) is not None
