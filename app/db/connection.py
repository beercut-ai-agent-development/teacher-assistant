"""SQLite connection factory and schema bootstrap."""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

SCHEMA_PATH = Path(__file__).with_name("schema.sql")
DEFAULT_BUSY_TIMEOUT_MS = 5000


def connect(
    db_path: Path | str, busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS
) -> sqlite3.Connection:
    is_memory = str(db_path) == ":memory:"
    if not is_memory:
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)}")
    if not is_memory:
        conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    conn.commit()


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


@contextmanager
def write_transaction(conn: sqlite3.Connection) -> Iterator[None]:
    """Run the block atomically, holding the write lock from its first statement.

    With no transaction open, the block runs in `immediate_transaction`: a concurrent writer
    makes it wait up to the busy timeout. (A deferred transaction that reads first, and the
    first FTS5 statement on a fresh connection always reads first, asks for the write lock
    while holding a read lock; SQLite then fails it at once with SQLITE_BUSY or
    SQLITE_BUSY_SNAPSHOT instead of waiting.) Inside a caller's open transaction the block
    is a savepoint: it is undone on failure, commits nothing, and the caller commits.

    Precondition of the nested shape: a caller that opens its own transaction must take the
    write lock before any read, by opening it with `write_transaction` or
    `immediate_transaction`. A caller's deferred `BEGIN` or `with conn:` that reads first
    brings the at-once failure back.
    """
    if not conn.in_transaction:
        with immediate_transaction(conn):
            yield
        return
    conn.execute("SAVEPOINT write_transaction")
    try:
        yield
    except BaseException:
        # Gone with the whole transaction (an automatic rollback, or the block rolled back):
        # then there is nothing to undo, and the original error is the one to raise.
        if conn.in_transaction:
            conn.execute("ROLLBACK TO write_transaction")
            conn.execute("RELEASE write_transaction")
        raise
    conn.execute("RELEASE write_transaction")
