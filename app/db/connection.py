"""SQLite connection factory and schema bootstrap."""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

SCHEMA_PATH = Path(__file__).with_name("schema.sql")


def connect(db_path: Path | str) -> sqlite3.Connection:
    is_memory = str(db_path) == ":memory:"
    if not is_memory:
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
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
