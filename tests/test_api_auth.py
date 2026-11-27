import re

from tests.helpers import login

DEMO_COURSES = [
    {"id": "da", "title": "Анализ данных", "can_publish": True, "groups": ["ПИ-22"]},
    {"id": "db", "title": "Базы данных", "can_publish": True, "groups": ["ИС-21"]},
]


def test_login_returns_courses_and_me_matches(api):
    client, _ = api()
    r = client.post("/api/auth/demo-login", json={"teacher_id": "teacher-demo"})
    assert r.status_code == 200
    body = r.json()
    assert body["teacher"] == {"id": "teacher-demo", "name": "Демо-преподаватель"}
    assert body["courses"] == DEMO_COURSES
    assert len(body["token"]) >= 40
    me = client.get("/api/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert me.json() == {"teacher": body["teacher"], "courses": DEMO_COURSES}

    guest = client.get("/api/me", headers=login(client, "teacher-guest")).json()
    assert guest["courses"] == [
        {"id": "da", "title": "Анализ данных", "can_publish": False, "groups": ["ПИ-22"]}
    ]


def test_requests_without_token_are_401(api):
    client, _ = api()
    for headers in ({}, {"Authorization": "Bearer not-a-token"}, {"Authorization": "Basic x"}):
        r = client.get("/api/schedule", headers=headers)
        assert r.status_code == 401
        error = r.json()["error"]
        assert error["code"] == "unauthorized" and error["message"] and error["details"] == {}


def test_access_code_is_enforced_when_configured(api):
    client, _ = api(demo_access_code="let-me-in")
    for body in ({}, {"access_code": "wrong"}):
        r = client.post("/api/auth/demo-login", json={"teacher_id": "teacher-demo", **body})
        assert r.status_code == 401
        assert r.json()["error"]["code"] == "invalid_credentials"
    headers = login(client, access_code="let-me-in")
    assert client.get("/api/me", headers=headers).status_code == 200


def test_unknown_teacher_is_401(api):
    client, _ = api()
    r = client.post("/api/auth/demo-login", json={"teacher_id": "teacher-nobody"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"


def test_request_id_is_echoed_or_generated(api):
    client, _ = api()
    assert (
        client.get("/api/health", headers={"X-Request-ID": "abc-123"}).headers["X-Request-ID"]
        == "abc-123"
    )
    for headers in ({}, {"X-Request-ID": "bad id!"}, {"X-Request-ID": "x" * 65}):
        generated = client.get("/api/health", headers=headers).headers["X-Request-ID"]
        assert re.fullmatch(r"req_[0-9a-f]{12}", generated)
    # Error responses carry the id as well.
    r = client.get("/api/me", headers={"X-Request-ID": "abc-124"})
    assert r.status_code == 401 and r.headers["X-Request-ID"] == "abc-124"
