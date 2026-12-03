"""Course materials: Markdown documents split into anchored sections with FTS5 search."""

import re
import sqlite3
from dataclasses import dataclass
from datetime import datetime

from pydantic import BaseModel

from app.clock import Clock
from app.db.connection import write_transaction
from app.demo.flags import get_demo_flag
from app.sources.schedule import SourceUnavailable
from app.sources.text import (
    QUERY_FILLER_STEMS,
    STEM_VERSION,
    expand_query_stems,
    slugify,
    stem_tokens,
    with_synonyms,
)

_HEADING_RE = re.compile(r"^#{2,3}\s+(.*\S)\s*$")
_TITLE_RE = re.compile(r"^#\s+")
_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})")
SEARCH_MAX_LIMIT = 50
SEARCH_MAX_STEMS = 20
_INTRO_SLUG = "intro"
_SECTION_SLUG = "section"  # for a heading with no letters or digits


class SourceRef(BaseModel):
    anchor: str
    title: str


def _source_title(section: "Section | SectionHit") -> str:
    """«Document — Section»; an intro section titled as its document is the document alone."""
    if section.section_title == section.document_title:
        return section.document_title
    return f"{section.document_title} — {section.section_title}"


class Section(BaseModel):
    anchor: str
    course_id: str
    document_slug: str
    document_title: str
    section_title: str
    text: str

    def ref(self) -> SourceRef:
        return SourceRef(anchor=self.anchor, title=_source_title(self))


class SectionHit(BaseModel):
    anchor: str
    course_id: str
    document_title: str
    section_title: str
    text: str
    score: float

    def ref(self) -> SourceRef:
        return SourceRef(anchor=self.anchor, title=_source_title(self))


class Document(BaseModel):
    course_id: str
    slug: str
    title: str
    kind: str
    markdown: str


class DocumentInfo(BaseModel):
    course_id: str
    slug: str
    title: str
    kind: str
    updated_at: datetime


@dataclass
class _ParsedSection:
    slug: str
    title: str
    text: str


def _split_sections(markdown: str, document_title: str) -> list[_ParsedSection]:
    """Split Markdown into sections at `##`/`###` headings outside fenced code blocks."""
    intro: list[str] = []
    sections: list[tuple[str, list[str]]] = []
    # The open fence: only a fence of the same character, as long or longer, closes it.
    fence: str | None = None
    seen_title = False
    for line in markdown.splitlines():
        marker = _FENCE_RE.match(line)
        if marker and fence is None:
            fence = marker.group(1)
        elif marker and marker.group(1)[0] == fence[0] and len(marker.group(1)) >= len(fence):
            fence = None
        elif fence is None:
            if not seen_title and _TITLE_RE.match(line):
                seen_title = True
                continue
            heading = _HEADING_RE.match(line)
            if heading:
                sections.append((heading.group(1), []))
                continue
        (sections[-1][1] if sections else intro).append(line)

    used: set[str] = set()

    def unique(base: str) -> str:
        """`base`, else `base-2`, `base-3`, …: the first one no earlier section uses."""
        slug, number = base, 2
        while slug in used:
            slug, number = f"{base}-{number}", number + 1
        used.add(slug)
        return slug

    parsed: list[_ParsedSection] = []
    intro_text = "\n".join(intro).strip()
    if intro_text:
        parsed.append(_ParsedSection(unique(_INTRO_SLUG), document_title, intro_text))
    for title, lines in sections:
        slug = unique(slugify(title) or _SECTION_SLUG)
        parsed.append(_ParsedSection(slug, title, "\n".join(lines).strip()))
    return parsed


def _placeholders(values: list[str]) -> str:
    return ", ".join("?" * len(values))


class MaterialsStore:
    def __init__(self, conn: sqlite3.Connection, clock: Clock) -> None:
        self._conn = conn
        self._clock = clock

    def upsert_document(
        self, *, course_id: str, slug: str, title: str, kind: str, markdown: str
    ) -> list[str]:
        sections = _split_sections(markdown, title)
        anchors = [f"{course_id}/{slug}#{s.slug}" for s in sections]
        # Stemmed before the write lock is taken, so a long document does not hold it.
        stems = [(" ".join(stem_tokens(s.title)), " ".join(stem_tokens(s.text))) for s in sections]
        conn = self._conn
        # Atomic on its own, and nests inside a caller's transaction as a savepoint.
        with write_transaction(conn):
            conn.execute(
                "DELETE FROM sections_fts WHERE anchor IN"
                " (SELECT anchor FROM sections WHERE course_id = ? AND document_slug = ?)",
                (course_id, slug),
            )
            conn.execute(
                "DELETE FROM sections WHERE course_id = ? AND document_slug = ?", (course_id, slug)
            )
            conn.execute(
                "INSERT INTO documents (course_id, slug, title, kind, markdown, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(course_id, slug) DO UPDATE SET title = excluded.title,"
                " kind = excluded.kind, markdown = excluded.markdown,"
                " updated_at = excluded.updated_at",
                (course_id, slug, title, kind, markdown, self._clock.now().isoformat()),
            )
            rows = zip(sections, anchors, stems, strict=True)
            for position, (section, anchor, (title_stems, body_stems)) in enumerate(rows):
                conn.execute(
                    "INSERT INTO sections (anchor, course_id, document_slug, position, title, text)"
                    " VALUES (?, ?, ?, ?, ?, ?)",
                    (anchor, course_id, slug, position, section.title, section.text),
                )
                conn.execute(
                    "INSERT INTO sections_fts (anchor, course_id, title_stems, body_stems)"
                    " VALUES (?, ?, ?, ?)",
                    (anchor, course_id, title_stems, body_stems),
                )
        return anchors

    def rebuild_index_if_stale(self) -> bool:
        """Rebuild the full-text rows when they were stemmed by another `STEM_VERSION`."""
        row = self._conn.execute(
            "SELECT value FROM search_index WHERE key = 'stem_version'"
        ).fetchone()
        if row is not None and row["value"] == STEM_VERSION:
            return False
        with write_transaction(self._conn):
            self._conn.execute("DELETE FROM sections_fts")
            for section in self._conn.execute(
                "SELECT anchor, course_id, title, text FROM sections"
            ):
                self._conn.execute(
                    "INSERT INTO sections_fts (anchor, course_id, title_stems, body_stems)"
                    " VALUES (?, ?, ?, ?)",
                    (
                        section["anchor"],
                        section["course_id"],
                        " ".join(stem_tokens(section["title"])),
                        " ".join(stem_tokens(section["text"])),
                    ),
                )
            self._conn.execute(
                "INSERT INTO search_index (key, value) VALUES ('stem_version', ?)"
                " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (STEM_VERSION,),
            )
        return True

    def delete_document(self, *, course_id: str, slug: str) -> None:
        """Remove the document with its sections and their full-text rows; no-op if absent."""
        conn = self._conn
        with write_transaction(conn):
            conn.execute(
                "DELETE FROM sections_fts WHERE anchor IN"
                " (SELECT anchor FROM sections WHERE course_id = ? AND document_slug = ?)",
                (course_id, slug),
            )
            conn.execute(
                "DELETE FROM sections WHERE course_id = ? AND document_slug = ?", (course_id, slug)
            )
            conn.execute(
                "DELETE FROM documents WHERE course_id = ? AND slug = ?", (course_id, slug)
            )

    def put_document(
        self, *, course_id: str, slug: str, title: str, kind: str, markdown: str
    ) -> list[str]:
        """Create or replace the document in its own committed transaction."""
        with write_transaction(self._conn):
            return self.upsert_document(
                course_id=course_id, slug=slug, title=title, kind=kind, markdown=markdown
            )

    def get_document(self, course_id: str, slug: str) -> Document | None:
        row = self._conn.execute(
            "SELECT course_id, slug, title, kind, markdown FROM documents"
            " WHERE course_id = ? AND slug = ?",
            (course_id, slug),
        ).fetchone()
        return Document(**dict(row)) if row else None

    def get_markdown(self, course_id: str, slug: str) -> str | None:
        row = self._conn.execute(
            "SELECT markdown FROM documents WHERE course_id = ? AND slug = ?", (course_id, slug)
        ).fetchone()
        return row["markdown"] if row else None

    def list_documents(self, course_ids: list[str]) -> list[DocumentInfo]:
        if not course_ids:
            return []
        rows = self._conn.execute(
            "SELECT course_id, slug, title, kind, updated_at FROM documents"
            f" WHERE course_id IN ({_placeholders(course_ids)}) ORDER BY course_id, slug",
            course_ids,
        ).fetchall()
        return [DocumentInfo(**dict(row)) for row in rows]

    def search(self, *, course_ids: list[str], query: str, limit: int = 5) -> list[SectionHit]:
        self.require_available()
        # The cap counts only the query's own stems; the scale stems of a grading query come after.
        own = [stem for stem in stem_tokens(query) if stem not in QUERY_FILLER_STEMS]
        stems = list(dict.fromkeys(own))[:SEARCH_MAX_STEMS]
        stems = expand_query_stems(with_synonyms(stems))
        limit = min(max(limit, 1), SEARCH_MAX_LIMIT)
        if not stems or not course_ids:
            return []
        # Stems contain only [0-9a-zа-я], and each is quoted, so no FTS syntax can leak in.
        match = " OR ".join(f'"{stem}"' for stem in stems)
        rows = self._conn.execute(
            "SELECT s.anchor, s.course_id, d.title AS document_title, s.title AS section_title,"
            " s.text, -bm25(sections_fts, 0, 0, 3.0, 1.0) AS score"
            " FROM sections_fts"
            " JOIN sections AS s ON s.anchor = sections_fts.anchor"
            " JOIN documents AS d ON d.course_id = s.course_id AND d.slug = s.document_slug"
            f" WHERE sections_fts MATCH ? AND sections_fts.course_id IN"
            f" ({_placeholders(course_ids)})"
            " ORDER BY bm25(sections_fts, 0, 0, 3.0, 1.0), s.anchor LIMIT ?",
            [match, *course_ids, limit],
        ).fetchall()
        return [SectionHit(**dict(row)) for row in rows]

    def get_section(self, anchor: str) -> Section | None:
        self.require_available()
        row = self._conn.execute(
            "SELECT s.anchor, s.course_id, s.document_slug, d.title AS document_title,"
            " s.title AS section_title, s.text FROM sections AS s"
            " JOIN documents AS d ON d.course_id = s.course_id AND d.slug = s.document_slug"
            " WHERE s.anchor = ?",
            (anchor,),
        ).fetchone()
        return Section(**dict(row)) if row else None

    def document_sections(self, course_id: str, slug: str) -> list[Section]:
        """Sections of one document in document order; `[]` for an unknown document."""
        self.require_available()
        rows = self._conn.execute(
            "SELECT s.anchor, s.course_id, s.document_slug, d.title AS document_title,"
            " s.title AS section_title, s.text FROM sections AS s"
            " JOIN documents AS d ON d.course_id = s.course_id AND d.slug = s.document_slug"
            " WHERE s.course_id = ? AND s.document_slug = ? ORDER BY s.position",
            (course_id, slug),
        ).fetchall()
        return [Section(**dict(row)) for row in rows]

    def require_available(self) -> None:
        """Raise `SourceUnavailable` while the demo outage switch of the materials is on."""
        if get_demo_flag(self._conn, "materials_down"):
            raise SourceUnavailable("materials")
