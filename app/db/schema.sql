-- Data contract of the application. Every statement is idempotent.

CREATE TABLE IF NOT EXISTS teachers (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    teacher_id TEXT NOT NULL REFERENCES teachers(id),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS courses (
    id    TEXT PRIMARY KEY,
    title TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS course_groups (
    course_id TEXT NOT NULL REFERENCES courses(id),
    group_id  TEXT NOT NULL REFERENCES groups(id),
    PRIMARY KEY (course_id, group_id)
);

CREATE TABLE IF NOT EXISTS teacher_courses (
    teacher_id  TEXT NOT NULL REFERENCES teachers(id),
    course_id   TEXT NOT NULL REFERENCES courses(id),
    can_publish INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (teacher_id, course_id)
);

CREATE TABLE IF NOT EXISTS lessons (
    id        TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id),
    group_id  TEXT NOT NULL REFERENCES groups(id),
    starts_at TEXT NOT NULL,
    ends_at   TEXT NOT NULL,
    kind      TEXT NOT NULL,
    topic     TEXT NOT NULL,
    room      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    course_id  TEXT NOT NULL REFERENCES courses(id),
    slug       TEXT NOT NULL,
    title      TEXT NOT NULL,
    kind       TEXT NOT NULL,
    markdown   TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (course_id, slug)
);

CREATE TABLE IF NOT EXISTS sections (
    anchor        TEXT PRIMARY KEY,
    course_id     TEXT NOT NULL,
    document_slug TEXT NOT NULL,
    position      INTEGER NOT NULL,
    title         TEXT NOT NULL,
    text          TEXT NOT NULL,
    FOREIGN KEY (course_id, document_slug) REFERENCES documents(course_id, slug) ON DELETE CASCADE
);

CREATE VIRTUAL TABLE IF NOT EXISTS sections_fts USING fts5(
    anchor UNINDEXED,
    course_id UNINDEXED,
    title_stems,
    body_stems,
    tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS drafts (
    id              TEXT PRIMARY KEY,
    teacher_id      TEXT NOT NULL REFERENCES teachers(id),
    course_id       TEXT NOT NULL REFERENCES courses(id),
    kind            TEXT NOT NULL CHECK (kind IN ('assignment', 'announcement', 'lesson_plan', 'feedback')),
    current_version INTEGER NOT NULL,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS draft_versions (
    draft_id     TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    version      INTEGER NOT NULL,
    group_id     TEXT REFERENCES groups(id),
    title        TEXT NOT NULL,
    body         TEXT NOT NULL,
    deadline     TEXT,
    sources_json TEXT NOT NULL DEFAULT '[]',
    content_hash TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    PRIMARY KEY (draft_id, version)
);

CREATE TABLE IF NOT EXISTS publication_previews (
    id           TEXT PRIMARY KEY,
    draft_id     TEXT NOT NULL REFERENCES drafts(id),
    version      INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    teacher_id   TEXT NOT NULL REFERENCES teachers(id),
    status       TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'stale')),
    created_at   TEXT NOT NULL,
    resolved_at  TEXT
);

-- The stand's publication journal. Rows are created only by PublicationService.confirm.
CREATE TABLE IF NOT EXISTS publications (
    id           TEXT PRIMARY KEY,
    preview_id   TEXT NOT NULL UNIQUE REFERENCES publication_previews(id),
    draft_id     TEXT NOT NULL REFERENCES drafts(id),
    version      INTEGER NOT NULL,
    kind         TEXT NOT NULL,
    course_id    TEXT NOT NULL REFERENCES courses(id),
    group_id     TEXT NOT NULL REFERENCES groups(id),
    title        TEXT NOT NULL,
    body         TEXT NOT NULL,
    deadline     TEXT,
    teacher_id   TEXT NOT NULL REFERENCES teachers(id),
    published_at TEXT NOT NULL,
    UNIQUE (draft_id, version)
);

CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    teacher_id TEXT NOT NULL REFERENCES teachers(id),
    state_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content         TEXT NOT NULL,
    meta_json       TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL
);

-- Audit journal: identifiers and statuses only. Never message texts, document texts or keys.
CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT NOT NULL,
    request_id  TEXT NOT NULL,
    trace_id    TEXT NOT NULL,
    teacher_id  TEXT,
    tool        TEXT NOT NULL,
    status      TEXT NOT NULL,
    detail_code TEXT
);

-- Version of the stemming the full-text index was built with (`stem_version`).
CREATE TABLE IF NOT EXISTS search_index (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_flags (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Student works uploaded by a teacher. Kept as text; never sent to the model outside `<data>`.
CREATE TABLE IF NOT EXISTS submissions (
    id         TEXT PRIMARY KEY,
    teacher_id TEXT NOT NULL REFERENCES teachers(id),
    name       TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- Files generated for a teacher (slides), downloaded through `GET /api/files/{id}`.
CREATE TABLE IF NOT EXISTS files (
    id         TEXT PRIMARY KEY,
    teacher_id TEXT NOT NULL REFERENCES teachers(id),
    course_id  TEXT NOT NULL REFERENCES courses(id),
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    content    BLOB NOT NULL,
    created_at TEXT NOT NULL
);

-- A feedback draft never reaches the publication journal, whatever code path tries.
CREATE TRIGGER IF NOT EXISTS feedback_cannot_be_published
BEFORE INSERT ON publications
WHEN EXISTS (SELECT 1 FROM drafts WHERE id = NEW.draft_id AND kind = 'feedback')
BEGIN
    SELECT RAISE(ABORT, 'feedback is not publishable');
END;
