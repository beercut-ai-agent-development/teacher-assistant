import pytest

from tests.helpers import create_draft, login

KRITERII = "db/praktika-4#kriterii-i-shkala"


def test_schedule_today_and_next(api):  # S1
    client, _ = api()
    headers = login(client)
    r = client.get("/api/schedule", headers=headers)
    assert r.status_code == 200
    lessons = r.json()["lessons"]
    assert [(lesson["id"], lesson["starts_at"]) for lesson in lessons] == [
        ("lesson-1", "2026-12-02T09:00:00+09:00"),
        ("lesson-2", "2026-12-02T11:00:00+09:00"),
    ]
    assert lessons[0]["room"] == "А-305" and lessons[0]["course_title"] == "Базы данных"
    r = client.get("/api/schedule", params={"period": "next", "course_id": "db"}, headers=headers)
    assert [lesson["id"] for lesson in r.json()["lessons"]] == ["lesson-1"]
    r = client.get("/api/schedule", params={"period": "week", "group_id": "ИС-21"}, headers=headers)
    assert [lesson["id"] for lesson in r.json()["lessons"]] == ["lesson-1", "lesson-3"]
    r = client.get("/api/schedule", params={"period": "month"}, headers=headers)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


def test_schedule_unavailable_is_503_then_recovers(api):
    client, _ = api()
    headers = login(client)
    r = client.post("/api/demo/flags", json={"schedule_down": True}, headers=headers)
    assert r.json() == {
        "flags": {"schedule_down": True, "materials_down": False, "pdf_conflict": False}
    }
    r = client.get("/api/schedule", headers=headers)
    assert r.status_code == 503
    error = r.json()["error"]
    assert error["code"] == "source_unavailable" and error["details"] == {"source": "schedule"}
    client.post("/api/demo/flags", json={"schedule_down": False}, headers=headers)
    assert client.get("/api/schedule", headers=headers).status_code == 200


def test_source_viewer_returns_section_and_404_for_unknown_anchor(api):  # Review Focus 5
    client, _ = api()
    headers = login(client)
    r = client.get("/api/sources?anchor=db/praktika-4%23kriterii-i-shkala", headers=headers)
    assert r.status_code == 200
    section = r.json()
    assert section["anchor"] == KRITERII and "шкала 6 + 4" in section["text"]
    assert section["document_title"] == "Практика 4. Соединения таблиц (JOIN)"
    r = client.get("/api/sources", params={"anchor": "db/praktika-4#net-takogo"}, headers=headers)
    assert r.status_code == 404 and r.json()["error"]["code"] == "source_not_found"
    client.post("/api/demo/flags", json={"materials_down": True}, headers=headers)
    r = client.get("/api/sources", params={"anchor": KRITERII}, headers=headers)
    assert r.status_code == 503 and r.json()["error"]["details"] == {"source": "materials"}


def test_renamed_heading_breaks_anchor_but_not_the_draft(api):
    client, _ = api()
    headers = login(client)
    draft_id = create_draft(client, source_anchors=["db/metodichka#sroki"])
    doc = client.get("/api/materials/db/metodichka", headers=headers).json()
    renamed = doc["markdown"].replace("## Сроки\n", "## Сроки сдачи\n")
    r = client.put("/api/materials/db/metodichka", json={"markdown": renamed}, headers=headers)
    assert r.status_code == 200 and "db/metodichka#sroki-sdachi" in r.json()["anchors"]
    r = client.get("/api/sources", params={"anchor": "db/metodichka#sroki"}, headers=headers)
    assert r.status_code == 404 and r.json()["error"]["code"] == "source_not_found"
    r = client.get(f"/api/drafts/{draft_id}", headers=headers)
    assert r.status_code == 200
    assert [s["anchor"] for s in r.json()["current"]["sources"]] == ["db/metodichka#sroki"]


def test_materials_list_read_and_replace(api):
    client, _ = api()
    headers = login(client)
    documents = client.get("/api/materials", headers=headers).json()["documents"]
    assert [(d["course_id"], d["slug"]) for d in documents] == [
        ("da", "praktikum"),
        ("db", "lekciya-4"),
        ("db", "metodichka"),
        ("db", "praktika-4"),
    ]
    doc = client.get("/api/materials/db/metodichka", headers=headers).json()
    assert doc["course_id"] == "db" and doc["slug"] == "metodichka" and doc["kind"] == "guide"
    assert doc["title"] == "Методические указания по курсу «Базы данных»"
    markdown = doc["markdown"] + "\n## Новое правило\n\nРаботы без отчёта не принимаются.\n"
    r = client.put("/api/materials/db/metodichka", json={"markdown": markdown}, headers=headers)
    assert r.status_code == 200
    assert "db/metodichka#novoe-pravilo" in r.json()["anchors"]
    again = client.get("/api/materials/db/metodichka", headers=headers).json()
    assert again["markdown"] == markdown
    assert (again["title"], again["kind"]) == (doc["title"], doc["kind"])
    section = client.get(
        "/api/sources", params={"anchor": "db/metodichka#novoe-pravilo"}, headers=headers
    ).json()
    assert section["text"] == "Работы без отчёта не принимаются."
    r = client.get("/api/materials/db/net-takogo", headers=headers)
    assert r.status_code == 404 and r.json()["error"]["code"] == "document_not_found"


def test_new_document_requires_title(api):
    client, _ = api()
    headers = login(client)
    r = client.put(
        "/api/materials/db/zametka", json={"markdown": "## Раздел\n\nТекст."}, headers=headers
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert client.get("/api/materials/db/zametka", headers=headers).status_code == 404
    r = client.put(
        "/api/materials/db/zametka",
        json={"markdown": "## Раздел\n\nТекст.", "title": "Заметка"},
        headers=headers,
    )
    assert r.status_code == 200 and r.json() == {"anchors": ["db/zametka#razdel"]}
    doc = client.get("/api/materials/db/zametka", headers=headers).json()
    assert (doc["title"], doc["kind"]) == ("Заметка", "note")


@pytest.mark.parametrize("slug", ["a%23b", "a%20b", "a%D0%B1", "a%3Fb", "a" * 300, "-a"])
def test_malformed_document_address_is_422(api, slug):
    client, _ = api()
    headers = login(client)
    put = {"markdown": "## Раздел\n\nТекст.", "title": "Заметка"}
    before = client.get("/api/materials", headers=headers).json()["documents"]
    for r in (
        client.get(f"/api/materials/db/{slug}", headers=headers),
        client.put(f"/api/materials/db/{slug}", json=put, headers=headers),
    ):
        assert r.status_code == 422, r.text
        error = r.json()["error"]
        assert (error["code"], error["details"]) == ("validation_error", {"field": "slug"})
        assert error["message"].startswith("Адрес документа")
    assert client.get("/api/materials", headers=headers).json()["documents"] == before


def test_guest_cannot_read_or_edit_other_course(api):
    client, _ = api()
    headers = login(client, "teacher-guest")
    for r in (
        client.get("/api/materials/db/metodichka", headers=headers),
        client.put("/api/materials/db/metodichka", json={"markdown": "x"}, headers=headers),
        client.get("/api/sources", params={"anchor": KRITERII}, headers=headers),
    ):
        assert r.status_code == 403 and r.json()["error"]["code"] == "course_forbidden"
    documents = client.get("/api/materials", headers=headers).json()["documents"]
    assert {d["course_id"] for d in documents} == {"da"}
    demo = login(client)
    assert client.get("/api/materials/db/metodichka", headers=demo).json()["markdown"] != "x"


def test_demo_reset_clears_state_and_sessions(api):
    client, _ = api()
    headers = login(client)
    draft_id = create_draft(
        client,
        text="Срок 06.12.2026 18:00, задание по практике 4 для ИС-21",
        deadline="06.12.2026 18:00",
    )
    preview = client.post(f"/api/drafts/{draft_id}/preview", headers=headers).json()
    client.post(f"/api/previews/{preview['id']}/confirm", headers=headers)
    client.post("/api/demo/flags", json={"schedule_down": True}, headers=headers)
    assert client.get("/api/publications", headers=headers).json()["total"] == 1

    r = client.post("/api/demo/reset", headers=headers)
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    r = client.get("/api/me", headers=headers)
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
    fresh = login(client)
    assert client.get("/api/publications", headers=fresh).json() == {
        "publications": [],
        "total": 0,
    }
    assert client.get("/api/drafts", headers=fresh).json() == {"drafts": []}
    assert client.get("/api/schedule", headers=fresh).status_code == 200


def test_unhandled_error_is_an_envelope_with_request_id_and_cors(api):  # I6
    client, _ = api()

    @client.app.get("/api/boom")
    def boom():
        raise RuntimeError("секретный текст исключения")

    r = client.get(
        "/api/boom", headers={"Origin": "http://localhost:5173", "X-Request-ID": "req-boom"}
    )
    assert r.status_code == 500
    assert r.json() == {
        "error": {"code": "internal_error", "message": "Внутренняя ошибка сервера.", "details": {}}
    }
    assert r.headers["X-Request-ID"] == "req-boom"
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "секретный" not in r.text


def test_document_with_intro_and_intro_heading_gets_unique_anchors(api):  # I6
    client, _ = api()
    headers = login(client)
    markdown = (
        "# Памятка\n\nВводный текст.\n\n## Intro\n\nА.\n\n## A\n\nБ.\n\n## A\n\nВ.\n\n## A-2\n\nГ."
    )
    r = client.put(
        "/api/materials/db/pamyatka",
        json={"markdown": markdown, "title": "Памятка"},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    anchors = r.json()["anchors"]
    assert anchors == [
        "db/pamyatka#intro",
        "db/pamyatka#intro-2",
        "db/pamyatka#a",
        "db/pamyatka#a-2",
        "db/pamyatka#a-2-2",
    ]


def test_materials_routes_honour_the_outage_switch(api):  # wave 1
    client, _ = api()
    headers = login(client)
    doc = client.get("/api/materials/db/metodichka", headers=headers).json()
    client.post("/api/demo/flags", json={"materials_down": True}, headers=headers)
    for r in (
        client.get("/api/materials", headers=headers),
        client.get("/api/materials/db/metodichka", headers=headers),
        client.put(
            "/api/materials/db/metodichka", json={"markdown": doc["markdown"]}, headers=headers
        ),
        client.get("/api/sources", params={"anchor": KRITERII}, headers=headers),
    ):
        assert r.status_code == 503, r.text
        assert r.json()["error"] == {
            "code": "source_unavailable",
            "message": "Материалы курсов сейчас недоступны. Повторите запрос позже.",
            "details": {"source": "materials"},
        }
    # The stand's own routes are not materials: they keep working during the outage.
    r = client.post("/api/demo/flags", json={"pdf_conflict": True}, headers=headers)
    assert r.status_code == 200 and r.json()["flags"]["pdf_conflict"] is True
    assert client.get("/api/demo/flags", headers=headers).status_code == 200
    client.post("/api/demo/flags", json={"materials_down": False}, headers=headers)
    assert client.get("/api/materials", headers=headers).status_code == 200
    assert client.get("/api/materials/db/metodichka", headers=headers).json() == doc
