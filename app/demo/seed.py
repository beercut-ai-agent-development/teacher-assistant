"""Reset the database to the base demo data set."""

import json
import sqlite3
from pathlib import Path

from app.clock import Clock
from app.db.connection import write_transaction
from app.sources.materials import MaterialsStore

DATA_DIR = Path(__file__).with_name("data")

# Children before parents, so the wipe works with foreign keys enabled.
_TABLES_TO_WIPE = (
    "files",
    "submissions",
    "audit_log",
    "messages",
    "conversations",
    "publications",
    "publication_previews",
    "draft_versions",
    "drafts",
    "sections_fts",
    "sections",
    "documents",
    "lessons",
    "teacher_courses",
    "course_groups",
    "sessions",
    "groups",
    "courses",
    "teachers",
    "demo_flags",
)


def reset_demo(conn: sqlite3.Connection, clock: Clock) -> None:
    data = json.loads((DATA_DIR / "base.json").read_text(encoding="utf-8"))
    with write_transaction(conn):
        for table in _TABLES_TO_WIPE:
            conn.execute(f"DELETE FROM {table}")
        conn.executemany("INSERT INTO teachers (id, name) VALUES (:id, :name)", data["teachers"])
        conn.executemany("INSERT INTO courses (id, title) VALUES (:id, :title)", data["courses"])
        conn.executemany("INSERT INTO groups (id) VALUES (?)", [(g,) for g in data["groups"]])
        conn.executemany(
            "INSERT INTO course_groups (course_id, group_id) VALUES (:course_id, :group_id)",
            data["course_groups"],
        )
        conn.executemany(
            "INSERT INTO teacher_courses (teacher_id, course_id, can_publish) VALUES (?, ?, ?)",
            [
                (tc["teacher_id"], tc["course_id"], int(tc["can_publish"]))
                for tc in data["teacher_courses"]
            ],
        )
        conn.executemany(
            "INSERT INTO lessons (id, course_id, group_id, starts_at, ends_at, kind, topic, room)"
            " VALUES (:id, :course_id, :group_id, :starts_at, :ends_at, :kind, :topic, :room)",
            data["lessons"],
        )
        store = MaterialsStore(conn, clock)
        for doc in data["documents"]:
            store.upsert_document(
                course_id=doc["course_id"],
                slug=doc["slug"],
                title=doc["title"],
                kind=doc["kind"],
                markdown=(DATA_DIR / doc["file"]).read_text(encoding="utf-8"),
            )


# The conflicting requirement of scenario E3: a second submission format for practice 4.
PDF_CONFLICT = {
    "course_id": "db",
    "slug": "praktika-4-format-pdf",
    "title": "Дополнение к практике 4",
    "kind": "note",
    "file": "fixtures/praktika-4-format-pdf.md",
}


def set_pdf_conflict(conn: sqlite3.Connection, clock: Clock, enabled: bool) -> None:
    """Add the conflicting document to course `db`, or remove it with its sections."""
    store = MaterialsStore(conn, clock)
    with write_transaction(conn):
        if enabled:
            store.upsert_document(
                course_id=PDF_CONFLICT["course_id"],
                slug=PDF_CONFLICT["slug"],
                title=PDF_CONFLICT["title"],
                kind=PDF_CONFLICT["kind"],
                markdown=(DATA_DIR / PDF_CONFLICT["file"]).read_text(encoding="utf-8"),
            )
        else:
            store.delete_document(course_id=PDF_CONFLICT["course_id"], slug=PDF_CONFLICT["slug"])


def pdf_conflict_enabled(conn: sqlite3.Connection) -> bool:
    row = conn.execute(
        "SELECT 1 FROM documents WHERE course_id = ? AND slug = ?",
        (PDF_CONFLICT["course_id"], PDF_CONFLICT["slug"]),
    ).fetchone()
    return row is not None
