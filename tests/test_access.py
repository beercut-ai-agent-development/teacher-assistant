import pytest

from app.access import AccessDenied, AccessService


def test_accessible_courses(conn):
    a = AccessService(conn)
    assert a.accessible_course_ids("teacher-demo") == ["da", "db"]
    assert a.accessible_course_ids("teacher-guest") == ["da"]
    assert a.accessible_course_ids("nobody") == []


def test_guest_cannot_see_db_or_publish(conn):
    a = AccessService(conn)
    with pytest.raises(AccessDenied) as e1:
        a.require_course("teacher-guest", "db")
    assert e1.value.code == "course_forbidden"
    with pytest.raises(AccessDenied) as e2:
        a.require_publish("teacher-guest", "da")
    assert e2.value.code == "publish_forbidden"
    a.require_course("teacher-guest", "da")
    a.require_publish("teacher-demo", "db")
