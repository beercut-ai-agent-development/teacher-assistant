import pytest
from fastapi.testclient import TestClient

from app.api.main import create_app
from app.config import Settings
from app.llm.client import ScriptedLLM
from tests.helpers import create_draft, login

BODY = "Уникальный текст задания про JOIN"


def setup_draft(api):
    """A client, demo-teacher headers and a draft as the agent saves it."""
    client, _ = api()
    headers = login(client)
    return client, headers, create_draft(client, body=BODY)


def total(client, headers):
    return client.get("/api/publications", headers=headers).json()["total"]


def ready_preview(client, headers, draft_id):
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"deadline": "06.12.2026 18:00"}, headers=headers
    )
    assert r.status_code == 200, r.text
    r = client.post(f"/api/drafts/{draft_id}/preview", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_preview_requires_deadline_then_shows_everything(api):  # S5
    client, headers, draft_id = setup_draft(api)
    r = client.post(f"/api/drafts/{draft_id}/preview", headers=headers)
    assert r.status_code == 422 and r.json()["error"]["code"] == "deadline_required"
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"deadline": "06.12.2026 18:00"}, headers=headers
    )
    assert r.json()["current"]["deadline"] == "2026-12-06T18:00:00+09:00"
    r = client.post(f"/api/drafts/{draft_id}/preview", headers=headers)
    assert r.status_code == 200
    preview = r.json()
    assert preview["status"] == "pending" and preview["draft_id"] == draft_id
    assert (preview["course_title"], preview["group_id"]) == ("Базы данных", "ИС-21")
    assert (preview["title"], preview["body"]) == ("Практика 4", BODY)
    assert preview["deadline"] == "2026-12-06T18:00:00+09:00" and preview["version"] == 2
    assert client.get(f"/api/previews/{preview['id']}", headers=headers).json() == preview
    assert total(client, headers) == 0
    r = client.get("/api/previews/prv_000000000000", headers=headers)
    assert r.status_code == 404 and r.json()["error"]["code"] == "preview_not_found"
    r = client.post("/api/drafts/drf_000000000000/preview", headers=headers)
    assert r.status_code == 404 and r.json()["error"]["code"] == "draft_not_found"


def test_cancel_edit_old_confirm_is_409_and_publishes_nothing(api):  # S6
    client, headers, draft_id = setup_draft(api)
    preview = ready_preview(client, headers, draft_id)
    r = client.post(f"/api/previews/{preview['id']}/cancel", headers=headers)
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"body": BODY + " и пояснение"}, headers=headers
    )
    assert r.json()["current"]["version"] == 3
    r = client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    assert r.status_code == 409
    error = r.json()["error"]
    assert error["code"] == "stale_confirmation" and error["details"]["current_version"] == 3
    assert total(client, headers) == 0


def test_confirm_twice_returns_same_record(api):  # S7
    client, headers, draft_id = setup_draft(api)
    preview = ready_preview(client, headers, draft_id)
    first = client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    second = client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    assert first.status_code == second.status_code == 200
    assert first.json()["created"] is True and second.json()["created"] is False
    record = first.json()["publication"]
    assert second.json()["publication"]["id"] == record["id"]
    assert total(client, headers) == 1
    assert (record["group_id"], record["body"], record["deadline"]) == (
        "ИС-21",
        BODY,
        "2026-12-06T18:00:00+09:00",
    )
    assert client.get("/api/publications", headers=headers).json()["publications"] == [record]
    r = client.post(f"/api/previews/{preview['id']}/cancel", headers=headers)
    assert r.status_code == 409 and r.json()["error"]["code"] == "already_published"


def test_guest_preview_is_403(api):
    client, _ = api()
    headers = login(client, "teacher-guest")
    draft_id = create_draft(
        client,
        teacher_id="teacher-guest",
        text="Подготовь задание для ПИ-22",
        course="da",
        group="ПИ-22",
        source_anchors=[],
    )
    r = client.post(f"/api/drafts/{draft_id}/preview", headers=headers)
    assert r.status_code == 403 and r.json()["error"]["code"] == "publish_forbidden"
    r = client.get(f"/api/drafts/{draft_id}", headers=login(client))
    assert r.status_code == 404 and r.json()["error"]["code"] == "draft_not_found"


def test_patch_null_clears_deadline_and_omitted_keeps_it(api):
    client, headers, draft_id = setup_draft(api)
    url = f"/api/drafts/{draft_id}"
    client.patch(url, json={"deadline": "06.12.2026 18:00"}, headers=headers)
    current = client.patch(url, json={"title": "Практика 4 (JOIN)"}, headers=headers).json()[
        "current"
    ]
    assert current["title"] == "Практика 4 (JOIN)" and current["body"] == BODY
    assert current["deadline"] == "2026-12-06T18:00:00+09:00" and current["group_id"] == "ИС-21"
    current = client.patch(url, json={"deadline": None}, headers=headers).json()["current"]
    assert current["deadline"] is None and current["title"] == "Практика 4 (JOIN)"
    current = client.patch(url, json={"group_id": None}, headers=headers).json()["current"]
    assert current["group_id"] is None
    r = client.patch(url, json={"title": None}, headers=headers)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


def test_bad_deadline_is_422(api):
    client, headers, draft_id = setup_draft(api)
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"deadline": "завтра вечером"}, headers=headers
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert client.get(f"/api/drafts/{draft_id}", headers=headers).json()["current"]["version"] == 1


def test_group_of_other_course_is_422_without_exception_text(api):
    client, headers, draft_id = setup_draft(api)
    r = client.patch(f"/api/drafts/{draft_id}", json={"group_id": "ПИ-22"}, headers=headers)
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "validation_error" and "does not belong" not in r.text
    assert error["details"] == {"field": "group_id"}


def test_publication_routes_are_audited_without_texts(api):
    client, headers, draft_id = setup_draft(api)
    headers = {**headers, "X-Request-ID": "req-audit-1"}
    preview = ready_preview(client, headers, draft_id)
    client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    client.post("/api/previews/prv_000000000000/cancel", headers=headers)
    r = client.get("/api/audit", params={"limit": 3}, headers=headers)
    assert r.status_code == 200
    records = r.json()["records"]
    assert [(x["tool"], x["status"], x["detail_code"]) for x in records] == [
        ("cancel_publication", "rejected", "preview_not_found"),
        ("confirm_publication", "ok", None),
        ("prepare_publication", "ok", None),
    ]
    assert all(x["trace_id"] == x["request_id"] == "req-audit-1" for x in records)
    assert all(x["teacher_id"] == "teacher-demo" for x in records)
    full = client.get("/api/audit", headers=headers)
    assert "save_draft" in full.text and BODY not in full.text and "Практика 4" not in full.text
    r = client.get("/api/audit", params={"limit": 501}, headers=headers)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


def test_patch_with_a_group_outside_the_course_is_422(api):  # I2
    client, headers, draft_id = setup_draft(api)
    r = client.patch(f"/api/drafts/{draft_id}", json={"group_id": "ПИ-22"}, headers=headers)
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "validation_error" and error["details"] == {"field": "group_id"}
    assert "course" not in error["message"]


GUEST_REQUESTS = [
    ("patch", "/api/drafts/{draft}", {"json": {"title": "Чужой заголовок"}}),
    ("post", "/api/drafts/{draft}/preview", {}),
    ("get", "/api/previews/{preview}", {}),
    ("post", "/api/previews/{preview}/confirm", {}),
    ("post", "/api/previews/{preview}/cancel", {}),
]


@pytest.mark.parametrize(("method", "path", "extra"), GUEST_REQUESTS)
def test_guest_cannot_touch_the_demo_teachers_draft_or_preview(api, method, path, extra):  # T7
    client, headers, draft_id = setup_draft(api)
    preview = ready_preview(client, headers, draft_id)
    guest = login(client, "teacher-guest")
    url = path.format(draft=draft_id, preview=preview["id"])
    r = getattr(client, method)(url, headers=guest, **extra)
    assert r.status_code == 404
    assert client.get(f"/api/previews/{preview['id']}", headers=headers).json() == preview
    current = client.get(f"/api/drafts/{draft_id}", headers=headers).json()["current"]
    assert (current["version"], current["title"]) == (2, "Практика 4")
    r = client.get("/api/schedule", params={"period": "week", "course_id": "db"}, headers=guest)
    assert r.status_code == 200 and all(
        lesson["course_id"] != "db" for lesson in r.json()["lessons"]
    )
    r = client.get("/api/publications", params={"course_id": "db"}, headers=guest)
    assert r.json() == {"publications": [], "total": 0}
    assert total(client, headers) == 0


def test_confirm_over_http_after_the_deadline_passed_is_422_and_audited(api, tmp_path):
    client, headers, draft_id = setup_draft(api)
    r = client.patch(
        f"/api/drafts/{draft_id}", json={"deadline": "02.12.2026 09:00"}, headers=headers
    )
    assert r.status_code == 200, r.text
    preview = client.post(f"/api/drafts/{draft_id}/preview", headers=headers).json()
    later = create_app(
        Settings(
            _env_file=None, db_path=tmp_path / "api.db", stand_now="2026-12-02T10:00:00+09:00"
        ),
        llm=ScriptedLLM([]),
    )
    late = TestClient(later)
    r = late.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    assert r.status_code == 422 and r.json()["error"]["code"] == "deadline_in_past"
    assert total(late, headers) == 0
    assert late.get(f"/api/previews/{preview['id']}", headers=headers).json()["status"] == "pending"
    (record,) = late.get("/api/audit", params={"limit": 1}, headers=headers).json()["records"]
    assert (record["tool"], record["status"], record["detail_code"]) == (
        "confirm_publication",
        "rejected",
        "deadline_in_past",
    )
