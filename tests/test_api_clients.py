"""Routes for the web and mobile clients: conversations, versions, usage, submissions, files."""

import sqlite3
from urllib.parse import quote

import pytest

from app.agent.deps import build_deps
from app.db.connection import connect
from app.demo.seed import DATA_DIR
from app.drafts import DraftKind
from tests.helpers import chat, create_draft, login, plan, said

PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
PARTIAL = (DATA_DIR / "submissions" / "practice4-partial.sql").read_text(encoding="utf-8")


def store_file(client, *, teacher_id="teacher-demo", name="Слайды.pptx", content=b"PK\x03\x04"):
    conn = connect(client.app.state.settings.db_path)
    try:
        deps = build_deps(conn, client.app.state.clock)
        return deps.files.create(
            teacher_id=teacher_id, course_id="db", name=name, kind="pptx", content=content
        )
    finally:
        conn.close()


def count(client, table):
    conn = connect(client.app.state.settings.db_path)
    try:
        return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
    finally:
        conn.close()


def error_code(response):
    return response.json()["error"]["code"]


# --- conversations ---------------------------------------------------------------------------


def test_conversations_list_and_messages(api):
    client, _ = api([plan(), said("Здравствуйте!"), plan(), said("Слушаю.")])
    headers = login(client)
    long_text = "Привет! " + "а" * 100
    first = chat(client, headers, long_text)
    second = chat(client, headers, "Ещё вопрос")

    r = client.get("/api/conversations", headers=headers)
    assert r.status_code == 200
    conversations = r.json()["conversations"]
    assert [c["id"] for c in conversations] == [
        second["conversation_id"],
        first["conversation_id"],
    ]
    assert conversations[1]["title"] == long_text[:80]
    assert conversations[1]["messages"] == 2 and conversations[0]["title"] == "Ещё вопрос"
    assert set(conversations[0]) == {"id", "created_at", "title", "messages"}

    r = client.get(f"/api/conversations/{first['conversation_id']}/messages", headers=headers)
    assert r.status_code == 200
    messages = r.json()["messages"]
    assert [(m["role"], m["content"]) for m in messages] == [
        ("user", long_text),
        ("assistant", first["text"]),
    ]
    assert all(set(m) == {"role", "content", "created_at"} for m in messages)


def test_another_teachers_conversation_is_404(api):  # Review Focus 3
    client, _ = api([plan(), said("Здравствуйте!")])
    owner = login(client)
    guest = login(client, "teacher-guest")
    cid = chat(client, owner, "Привет")["conversation_id"]
    r = client.get(f"/api/conversations/{cid}/messages", headers=guest)
    assert r.status_code == 404 and error_code(r) == "conversation_not_found"
    assert client.get("/api/conversations", headers=guest).json() == {"conversations": []}


def test_client_routes_require_the_token(api):
    client, _ = api()
    for path in (
        "/api/conversations",
        "/api/conversations/cnv_x/messages",
        "/api/drafts/drf_x/versions",
        "/api/model/usage",
        "/api/submissions",
        "/api/submissions/sub_x",
        "/api/files",
        "/api/files/file_x",
        "/api/demo/flags",
    ):
        r = client.get(path)
        assert r.status_code == 401 and error_code(r) == "unauthorized", path
    r = client.post("/api/submissions", json={"text": "SELECT 1;"})
    assert r.status_code == 401
    # The token is checked before the body is read.
    r = client.post(
        "/api/submissions", content=b"{bad", headers={"Content-Type": "application/json"}
    )
    assert r.status_code == 401


# --- draft versions --------------------------------------------------------------------------


def test_draft_versions_newest_first(api):
    client, _ = api()
    headers = login(client)
    draft_id = create_draft(client)
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"title": "Практика 4 (новая)"}, headers=headers
    )
    assert r.status_code == 200
    r = client.get(f"/api/drafts/{draft_id}/versions", headers=headers)
    assert r.status_code == 200
    versions = r.json()["versions"]
    assert [(v["version"], v["title"]) for v in versions] == [
        (2, "Практика 4 (новая)"),
        (1, "Практика 4"),
    ]
    for field in ("body", "group_id", "deadline", "created_at"):
        assert field in versions[0]
    guest = login(client, "teacher-guest")
    r = client.get(f"/api/drafts/{draft_id}/versions", headers=guest)
    assert r.status_code == 404 and error_code(r) == "draft_not_found"


# --- model usage -----------------------------------------------------------------------------


def test_model_usage_without_a_key(api):
    client, _ = api()
    headers = login(client)
    r = client.get("/api/model/usage", headers=headers)
    assert r.status_code == 200
    assert r.json() == {
        "configured": False,
        "offline": False,
        "used": None,
        "remaining": None,
        "tokens": None,
        "remaining_tokens": None,
    }


def test_model_usage_maps_and_caches_the_gateway_answer(api):
    client, _ = api(gigachat_api_key="test-key", llm_offline=True)
    calls = []

    def fetch(base_url, api_key):
        calls.append((base_url, api_key))
        return {"used": 12, "remaining": 88, "tokens": 3400, "remainingTokens": 96600}

    client.app.state.model_usage.fetch = fetch
    headers = login(client)
    first = client.get("/api/model/usage", headers=headers).json()
    second = client.get("/api/model/usage", headers=headers).json()
    assert (
        first
        == second
        == {
            "configured": True,
            "offline": True,
            "used": 12,
            "remaining": 88,
            "tokens": 3400,
            "remaining_tokens": 96600,
        }
    )
    assert calls == [("https://contest.ctai.dev/v1", "test-key")]


def test_model_usage_gateway_failure_gives_nulls(api):
    client, _ = api(gigachat_api_key="test-key")

    def fetch(base_url, api_key):
        raise OSError("gateway down")

    client.app.state.model_usage.fetch = fetch
    headers = login(client)
    r = client.get("/api/model/usage", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["configured"] is True
    assert [body[k] for k in ("used", "remaining", "tokens", "remaining_tokens")] == [None] * 4


# --- submissions -----------------------------------------------------------------------------


def test_json_and_multipart_uploads_give_the_same_record(api):
    client, _ = api()
    headers = login(client)
    r = client.post(
        "/api/submissions", json={"name": "practice4.sql", "text": PARTIAL}, headers=headers
    )
    assert r.status_code == 201
    from_json = r.json()
    assert set(from_json) == {"id", "name", "size", "created_at"}
    r = client.post(
        "/api/submissions",
        files={"file": ("practice4.sql", PARTIAL.encode("utf-8"), "application/sql")},
        headers=headers,
    )
    assert r.status_code == 201
    from_file = r.json()
    assert from_json["id"] != from_file["id"]
    assert (from_json["name"], from_json["size"]) == (from_file["name"], from_file["size"])
    assert from_json["size"] == len(PARTIAL.encode("utf-8"))

    texts = [
        client.get(f"/api/submissions/{s['id']}", headers=headers).json()
        for s in (from_json, from_file)
    ]
    assert texts[0]["text"] == texts[1]["text"] == PARTIAL
    listed = client.get("/api/submissions", headers=headers).json()["submissions"]
    assert [s["id"] for s in listed] == [from_file["id"], from_json["id"]]
    assert "text" not in listed[0]


def test_submission_default_names_and_bom(api):
    client, _ = api()
    headers = login(client)
    r = client.post("/api/submissions", json={"text": "SELECT 1;"}, headers=headers)
    assert r.status_code == 201 and r.json()["name"] == "submission.sql"
    r = client.post(
        "/api/submissions",
        files={"file": ("work.sql", b"\xef\xbb\xbfSELECT 2;", "application/sql")},
        headers=headers,
    )
    assert r.status_code == 201 and r.json()["name"] == "work.sql" and r.json()["size"] == 9
    text = client.get(f"/api/submissions/{r.json()['id']}", headers=headers).json()["text"]
    assert text == "SELECT 2;"
    r = client.post(
        "/api/submissions",
        files={"file": ("work.sql", b"SELECT 3;", "application/sql")},
        data={"name": "Иванов.sql"},
        headers=headers,
    )
    assert r.status_code == 201 and r.json()["name"] == "Иванов.sql"


def test_submission_size_limit(api):
    client, _ = api()
    headers = login(client)
    exact = b"-" * 65536
    r = client.post(
        "/api/submissions", files={"file": ("big.sql", exact, "text/plain")}, headers=headers
    )
    assert r.status_code == 201 and r.json()["size"] == 65536
    too_big = b"-" * (70 * 1024)
    r = client.post(
        "/api/submissions", files={"file": ("big.sql", too_big, "text/plain")}, headers=headers
    )
    assert r.status_code == 413 and error_code(r) == "submission_too_large"
    assert r.json()["error"]["message"] == "Работа больше 64 КБ."
    r = client.post("/api/submissions", json={"text": "я" * 40000}, headers=headers)
    assert r.status_code == 413 and error_code(r) == "submission_too_large"


@pytest.mark.parametrize("content", [b"\x89PNG\r\n\x1a\n\xff\xfe", b"SELECT 1;\x00"])
def test_binary_upload_is_not_text(api, content):
    client, _ = api()
    headers = login(client)
    r = client.post(
        "/api/submissions", files={"file": ("work.sql", content, "image/png")}, headers=headers
    )
    assert r.status_code == 422 and error_code(r) == "submission_not_text"
    assert r.json()["error"]["message"] == "Работа должна быть текстом в кодировке UTF-8."


def test_json_submission_with_nul_is_not_text(api):
    client, _ = api()
    headers = login(client)
    r = client.post("/api/submissions", json={"text": "SELECT\u0000 1;"}, headers=headers)
    assert r.status_code == 422 and error_code(r) == "submission_not_text"


def test_malformed_submission_requests(api):
    client, _ = api()
    headers = login(client)
    r = client.post("/api/submissions", json={"name": "x.sql"}, headers=headers)
    assert r.status_code == 422 and error_code(r) == "validation_error"
    r = client.post("/api/submissions", data={"name": "x.sql"}, headers=headers)
    assert r.status_code == 422 and error_code(r) == "validation_error"
    r = client.post(
        "/api/submissions",
        content=b"SELECT 1;",
        headers={**headers, "Content-Type": "text/plain"},
    )
    assert r.status_code == 422 and error_code(r) == "validation_error"
    r = client.post(
        "/api/submissions",
        content=b"{not json",
        headers={**headers, "Content-Type": "application/json"},
    )
    assert r.status_code == 422 and error_code(r) == "validation_error"


def test_another_teachers_submission_is_404(api):  # Review Focus 3
    client, _ = api()
    owner = login(client)
    guest = login(client, "teacher-guest")
    sid = client.post("/api/submissions", json={"text": PARTIAL}, headers=owner).json()["id"]
    r = client.get(f"/api/submissions/{sid}", headers=guest)
    assert r.status_code == 404 and error_code(r) == "submission_not_found"
    assert r.json()["error"]["message"] == "Работа не найдена."
    assert client.get("/api/submissions", headers=guest).json() == {"submissions": []}
    r = client.get("/api/submissions/sub_unknown", headers=owner)
    assert r.status_code == 404 and error_code(r) == "submission_not_found"


# --- files -----------------------------------------------------------------------------------


def test_file_list_and_download(api):
    client, _ = api()
    headers = login(client)
    content = b"PK\x03\x04 slides \x00\xff"
    stored = store_file(client, name="Слайды «JOIN».pptx", content=content)
    r = client.get("/api/files", headers=headers)
    assert r.status_code == 200
    [listed] = r.json()["files"]
    assert listed["id"] == stored.id and listed["id"].startswith("file_")
    assert {k: listed[k] for k in ("name", "kind", "size", "course_id")} == {
        "name": "Слайды «JOIN».pptx",
        "kind": "pptx",
        "size": len(content),
        "course_id": "db",
    }
    assert "created_at" in listed and "content" not in listed

    r = client.get(f"/api/files/{stored.id}", headers=headers)
    assert r.status_code == 200 and r.content == content
    assert r.headers["content-type"] == PPTX_TYPE
    disposition = r.headers["content-disposition"]
    assert disposition.startswith('attachment; filename="')
    assert disposition.endswith(f"filename*=UTF-8''{quote('Слайды «JOIN».pptx', safe='')}")
    disposition.encode("ascii")  # the header itself is plain ASCII


def test_another_teachers_file_is_404(api):  # Review Focus 3
    client, _ = api()
    stored = store_file(client)
    guest = login(client, "teacher-guest")
    r = client.get(f"/api/files/{stored.id}", headers=guest)
    assert r.status_code == 404 and error_code(r) == "file_not_found"
    assert r.json()["error"]["message"] == "Файл не найден."
    assert client.get("/api/files", headers=guest).json() == {"files": []}


# --- demo flags and reset --------------------------------------------------------------------


def test_demo_flags_report_all_three(api):
    client, _ = api()
    headers = login(client)
    r = client.get("/api/demo/flags", headers=headers)
    assert r.status_code == 200
    assert r.json() == {
        "flags": {"schedule_down": False, "materials_down": False, "pdf_conflict": False}
    }


def test_pdf_conflict_adds_and_removes_the_document(api):
    client, _ = api()
    headers = login(client)
    r = client.post("/api/demo/flags", json={"pdf_conflict": True}, headers=headers)
    assert r.status_code == 200 and r.json()["flags"]["pdf_conflict"] is True
    docs = client.get("/api/materials", headers=headers).json()["documents"]
    [doc] = [d for d in docs if d["slug"] == "praktika-4-format-pdf"]
    assert doc["course_id"] == "db" and doc["title"] == "Дополнение к практике 4"
    assert doc["kind"] == "note"
    assert client.get("/api/demo/flags", headers=headers).json()["flags"]["pdf_conflict"] is True
    assert count(client, "sections_fts") > 0
    with_conflict = count(client, "sections_fts")

    r = client.post("/api/demo/flags", json={"pdf_conflict": False}, headers=headers)
    assert r.status_code == 200 and r.json()["flags"]["pdf_conflict"] is False
    docs = client.get("/api/materials", headers=headers).json()["documents"]
    assert "praktika-4-format-pdf" not in {d["slug"] for d in docs}
    assert count(client, "sections_fts") < with_conflict
    r = client.get("/api/materials/db/praktika-4-format-pdf", headers=headers)
    assert r.status_code == 404


def test_reset_removes_the_conflict_submissions_and_files(api):
    client, _ = api()
    headers = login(client)
    client.post("/api/demo/flags", json={"pdf_conflict": True}, headers=headers)
    client.post("/api/submissions", json={"text": PARTIAL}, headers=headers)
    store_file(client)
    assert count(client, "submissions") == 1 and count(client, "files") == 1
    assert client.post("/api/demo/reset", headers=headers).status_code == 200
    assert count(client, "submissions") == 0 and count(client, "files") == 0
    headers = login(client)
    flags = client.get("/api/demo/flags", headers=headers).json()["flags"]
    assert flags["pdf_conflict"] is False


# --- the publication trigger -----------------------------------------------------------------


def test_feedback_draft_cannot_be_inserted_as_a_publication(deps):  # Review Focus 2
    draft = deps.drafts.create(
        teacher_id="teacher-demo",
        course_id="db",
        kind=DraftKind.FEEDBACK,
        title="Разбор работы",
        body="Хорошо",
        group_id="ИС-21",
    )
    conn = deps.conn
    with conn:
        conn.execute(
            "INSERT INTO publication_previews"
            " (id, draft_id, version, content_hash, teacher_id, status, created_at)"
            " VALUES ('prv_x', ?, 1, ?, 'teacher-demo', 'pending', 'x')",
            (draft.id, draft.current.content_hash),
        )
    with pytest.raises(sqlite3.IntegrityError, match="feedback is not publishable"), conn:
        conn.execute(
            "INSERT INTO publications (id, preview_id, draft_id, version, kind, course_id,"
            " group_id, title, body, deadline, teacher_id, published_at)"
            " VALUES ('pub_x', 'prv_x', ?, 1, 'feedback', 'db', 'ИС-21', 't', 'b', NULL,"
            " 'teacher-demo', 'x')",
            (draft.id,),
        )
    assert conn.execute("SELECT COUNT(*) FROM publications").fetchone()[0] == 0
