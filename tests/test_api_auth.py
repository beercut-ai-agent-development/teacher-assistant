import re
from datetime import datetime, timedelta

import pytest

from app.clock import TZ
from app.db.connection import connect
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


def _age_session(db_path, headers, hours):
    token = headers["Authorization"].removeprefix("Bearer ")
    conn = connect(db_path)
    with conn:
        created = (datetime.now(TZ) - timedelta(hours=hours)).isoformat()
        conn.execute("UPDATE sessions SET created_at = ? WHERE token = ?", (created, token))
    conn.close()


def test_login_stamps_the_session_with_real_time_not_the_stand_time(api, tmp_path):
    client, _ = api()
    login(client)
    conn = connect(tmp_path / "api.db")
    (created,) = conn.execute("SELECT created_at FROM sessions").fetchone()
    conn.close()
    assert abs(datetime.now(TZ) - datetime.fromisoformat(created)) < timedelta(minutes=5)


@pytest.mark.parametrize(("hours", "status"), [(11, 200), (13, 401)])
def test_a_session_older_than_12_hours_is_refused(api, tmp_path, hours, status):
    client, _ = api()
    headers = login(client)
    _age_session(tmp_path / "api.db", headers, hours)
    r = client.get("/api/me", headers=headers)
    assert r.status_code == status
    if status == 401:
        assert r.json() == client.get("/api/me").json()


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


@pytest.mark.parametrize("created", ["garbage", "2026-11-29T08:00:00"])
def test_a_malformed_or_naive_session_stamp_is_401(api, tmp_path, created):
    client, _ = api()
    headers = login(client)
    conn = connect(tmp_path / "api.db")
    with conn:
        conn.execute("UPDATE sessions SET created_at = ?", (created,))
    conn.close()
    r = client.get("/api/me", headers=headers)
    assert r.status_code == 401 and r.json() == client.get("/api/me").json()
