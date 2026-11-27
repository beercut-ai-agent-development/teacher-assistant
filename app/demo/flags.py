"""Demo switches stored in the `demo_flags` table."""

import sqlite3


def set_demo_flag(conn: sqlite3.Connection, key: str, value: bool) -> None:
    # `with conn` commits on success and rolls back on failure: no transaction is left open.
    with conn:
        conn.execute(
            "INSERT INTO demo_flags (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, "true" if value else "false"),
        )


def get_demo_flag(conn: sqlite3.Connection, key: str) -> bool:
    row = conn.execute("SELECT value FROM demo_flags WHERE key = ?", (key,)).fetchone()
    return row is not None and row["value"] == "true"
