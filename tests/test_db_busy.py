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
from app.publication import PublicationService
from app.sources.materials import MaterialsStore
from tests.helpers import chat, create_draft, lesson_fields, login, plan, said
from tests.test_api_chat import S3_TEXT, s3_script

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


def test_no_other_connection_commits_while_put_document_has_its_transaction_open(
    conn, clock, writer, holder
):
    """While the writer's transaction is open, every commit from another connection is refused.

    The other connection tries to commit at every step of the writer's virtual machine while
    the writer has a transaction open. Before the fix such commits succeeded: the deferred
    transaction held no write lock yet. This is the window that case (b), a commit between
    the writer's first read and its write, needs; holding the write lock from the first
    statement closes it. (The test does not reproduce the failed write of case (b) itself.)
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


def test_a_busy_error_while_opening_the_connection_answers_503(api, monkeypatch):
    client, _ = api(db_busy_timeout_ms=SHORT_TIMEOUT_MS)
    headers = login(client)
    db_path = client.app.state.settings.db_path

    def busy_connect(path, busy_timeout_ms):
        conn = connect(path, busy_timeout_ms)
        try:
            conn.execute("PRAGMA busy_timeout = 0")
            conn.execute("BEGIN IMMEDIATE")  # a real SQLITE_BUSY, raised by SQLite itself
        finally:
            conn.close()
        raise AssertionError("the write lock was expected to be held")

    monkeypatch.setattr("app.api.deps.connect", busy_connect)
    holder = connect(db_path)
    try:
        holder.execute("BEGIN IMMEDIATE")
        response = _put_over_http(client, headers)
    finally:
        if holder.in_transaction:
            holder.rollback()
        holder.close()
    assert response.status_code == 503, response.text
    assert response.json()["error"]["code"] == "database_busy"


def test_a_busy_error_from_a_route_without_the_request_connection_stays_a_500(api):
    """Without `get_conn` nothing records what the request changed: the safe 500 it is."""
    client, _ = api(db_busy_timeout_ms=SHORT_TIMEOUT_MS)
    db_path = client.app.state.settings.db_path

    def busy_without_get_conn():
        conn = sqlite3.connect(db_path, timeout=0)
        try:
            conn.execute("BEGIN IMMEDIATE")  # a real SQLITE_BUSY, raised by SQLite itself
        finally:
            conn.close()
        raise AssertionError("the write lock was expected to be held")

    # Mounted on this test's app only, ahead of the web client's catch-all mount.
    client.app.add_api_route("/api/test-busy", busy_without_get_conn, methods=["POST"])
    client.app.router.routes.insert(0, client.app.router.routes.pop())
    holder = connect(db_path)
    try:
        holder.execute("BEGIN IMMEDIATE")
        response = client.post("/api/test-busy")
    finally:
        if holder.in_transaction:
            holder.rollback()
        holder.close()
    assert response.status_code == 500, response.text
    assert response.json()["error"]["code"] == "internal_error"


def _assert_logged_as_unhandled_operational_error(caplog):
    messages = [record.getMessage() for record in caplog.records]
    assert any(m.startswith("unhandled OperationalError request_id=") for m in messages), messages
    assert not any("AttributeError" in m for m in messages), messages


def test_other_sqlite_errors_stay_a_500(api, monkeypatch, caplog):
    client, _ = api()
    headers = login(client)

    def broken(self, **_):
        self._conn.execute("SELECT * FROM nope")  # a real SQLite error, not a busy one

    monkeypatch.setattr(MaterialsStore, "put_document", broken)
    with caplog.at_level("WARNING", logger="app.api"):
        response = _put_over_http(client, headers)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    _assert_logged_as_unhandled_operational_error(caplog)


def test_an_operational_error_without_a_sqlite_code_stays_a_500(api, monkeypatch, caplog):
    client, _ = api()
    headers = login(client)

    def broken(self, **_):
        # Python's own errors (a column that is not UTF-8, say) carry no `sqlite_errorcode`.
        raise sqlite3.OperationalError("not produced by SQLite")

    monkeypatch.setattr(MaterialsStore, "put_document", broken)
    with caplog.at_level("WARNING", logger="app.api"):
        response = _put_over_http(client, headers)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    _assert_logged_as_unhandled_operational_error(caplog)


# --- a busy error after the request has committed something is not "repeat" -----------------


def _ready_preview(client, headers):
    draft_id = create_draft(client)
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"deadline": "06.12.2026 18:00"}, headers=headers
    )
    assert r.status_code == 200, r.text
    r = client.post(f"/api/drafts/{draft_id}/preview", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _publications(client, headers):
    return client.get("/api/publications", headers=headers).json()["total"]


def test_confirm_with_its_audit_write_busy_is_not_answered_as_retryable(api, monkeypatch):
    client, _ = api(db_busy_timeout_ms=SHORT_TIMEOUT_MS)
    headers = login(client)
    preview = _ready_preview(client, headers)
    holder = connect(client.app.state.settings.db_path)
    confirm = PublicationService.confirm

    def confirm_then_lock(self, **kwargs):
        result = confirm(self, **kwargs)  # committed: the publication exists now
        holder.execute("BEGIN IMMEDIATE")  # so the audit record that follows stays busy
        return result

    monkeypatch.setattr(PublicationService, "confirm", confirm_then_lock)
    try:
        response = client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    finally:
        if holder.in_transaction:
            holder.rollback()
        holder.close()
    monkeypatch.undo()
    assert response.status_code == 500, response.text
    assert response.json()["error"]["code"] == "internal_error"
    assert _publications(client, headers) == 1
    again = client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    assert again.status_code == 200 and again.json()["created"] is False
    assert _publications(client, headers) == 1


def test_a_turn_that_saved_a_draft_and_then_hit_a_busy_write_is_not_retryable(api):
    holder = {}

    def lock_then_answer(messages, tools):
        # The lesson plan is saved by now; every write of the turn after this answer is busy.
        conn = connect(client.app.state.settings.db_path)
        conn.execute("BEGIN IMMEDIATE")
        holder["conn"] = conn
        return said("- Проверьте клиента без заказов.")

    client, _ = api(
        [
            plan(
                schedule="next",
                search="JOIN практика задание",
                group="ИС-21",
                make=["lesson_plan", "assignment"],
            ),
            lesson_fields(),
            lock_then_answer,
        ],
        db_busy_timeout_ms=SHORT_TIMEOUT_MS,
    )
    headers = login(client)
    try:
        response = client.post(
            "/api/chat",
            json={"text": "Подготовь план занятия и задание по JOIN для ИС-21"},
            headers=headers,
        )
    finally:
        if "conn" in holder:
            holder["conn"].rollback()
            holder["conn"].close()
    assert "conn" in holder  # the turn reached the model call that takes the lock
    assert response.status_code == 500, response.text
    assert response.json()["error"]["code"] == "internal_error"
    # The lesson plan was committed before the lock; the assignment's save came after it.
    drafts = client.get("/api/drafts", headers=headers).json()["drafts"]
    assert [d["kind"] for d in drafts] == ["lesson_plan"]


# --- step 2: a chat turn holds no write transaction while it waits for the model -------------


def test_another_connection_can_write_during_every_model_call_of_the_full_cycle(api):
    """Creation, edit, prepare, cancel, stale confirm and publish: no write lock is held
    while the model is called, so another connection commits during each of the calls."""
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

    script = [
        *s3_script(),
        plan(deadline="06.12.2026 18:00", publish=True),
        plan(edit=True),
        said("Поясните каждый запрос."),
        plan(publish=True),
    ]
    client, llm = api([waiting_for_the_model(item) for item in script])
    headers = login(client)
    cid = chat(client, headers, S3_TEXT)["conversation_id"]
    ready = chat(client, headers, "Срок сдачи 06.12.2026 в 18:00, опубликуй задание", cid)
    assert ready["preview"]["status"] == "pending"
    assert "отменена" in chat(client, headers, "Отмена", cid)["text"]
    chat(client, headers, "Добавь пояснение к каждому запросу", cid)
    assert chat(client, headers, "Подтверждаю", cid)["publication"] is None  # stale
    assert chat(client, headers, "Опубликуй актуальную версию", cid)["preview"]["version"] == 3
    assert chat(client, headers, "Подтверждаю", cid)["publication"]["version"] == 3
    assert len(llm.calls) == len(script) == 7
    assert writes == ["ok"] * 7


# --- what the stores rely on stays: atomic alone, nested inside a caller's transaction ------


def _materials_state(conn):
    """The document, its sections and its search-index rows, as stored."""
    sections = conn.execute(
        "SELECT anchor, position, title, text FROM sections"
        " WHERE course_id = 'db' AND document_slug = 'metodichka' ORDER BY anchor"
    ).fetchall()
    index = conn.execute(
        "SELECT anchor, title_stems, body_stems FROM sections_fts"
        " WHERE anchor LIKE 'db/metodichka#%' ORDER BY anchor"
    ).fetchall()
    return _markdown(conn), [tuple(r) for r in sections], [tuple(r) for r in index]


class _BrokenClock:
    def now(self):
        raise RuntimeError("clock failed")


def test_a_failure_inside_upsert_rolls_its_own_transaction_back(conn):
    """`upsert_document` with no transaction open: `immediate_transaction` is the only layer."""
    before = _materials_state(conn)
    assert before[1] and before[2]  # the document has sections and index rows to lose
    assert not conn.in_transaction
    # `now()` is called after the deletes of sections and index rows have run.
    with pytest.raises(RuntimeError, match="clock failed"):
        MaterialsStore(conn, _BrokenClock()).upsert_document(
            course_id="db", slug="metodichka", title="Методичка", kind="note", markdown=NEW_MARKDOWN
        )
    assert not conn.in_transaction
    assert _materials_state(conn) == before


def test_a_failure_inside_put_document_undoes_the_nested_upsert(conn):
    """Through `put_document`: the upsert is a savepoint inside the put's own transaction."""
    before = _materials_state(conn)
    assert before[1] and before[2]
    with pytest.raises(RuntimeError, match="clock failed"):
        _put(conn, _BrokenClock())
    assert not conn.in_transaction
    assert _materials_state(conn) == before


def test_a_failure_before_the_upsert_transaction_changes_and_opens_nothing(
    conn, clock, monkeypatch
):
    before = _materials_state(conn)

    def fail(_text):
        raise RuntimeError("stemmer failed")

    monkeypatch.setattr("app.sources.materials.stem_tokens", fail)
    with pytest.raises(RuntimeError):
        _put(conn, clock)
    assert not conn.in_transaction
    assert _materials_state(conn) == before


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


def test_a_nested_write_whose_transaction_is_already_gone_raises_the_original_error(conn):
    with pytest.raises(ValueError, match="the original error"):
        with write_transaction(conn):
            with write_transaction(conn):
                set_demo_flag(conn, "schedule_down", True)
                conn.rollback()  # the whole transaction is gone, savepoint included
                raise ValueError("the original error")
    assert not conn.in_transaction
    assert not get_demo_flag(conn, "schedule_down")
