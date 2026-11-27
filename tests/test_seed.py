import re

from app.demo.flags import get_demo_flag, set_demo_flag
from app.demo.seed import reset_demo
from app.ids import new_id


def count(conn, table):
    return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def test_seed_loads_demo_set(conn):
    assert count(conn, "teachers") == 2 and count(conn, "courses") == 2
    assert count(conn, "lessons") == 3 and count(conn, "publications") == 0


def test_reset_is_idempotent_and_wipes_state(conn, clock):
    set_demo_flag(conn, "schedule_down", True)
    conn.execute(
        "INSERT INTO conversations (id, teacher_id, created_at) VALUES ('c1','teacher-demo','x')"
    )
    conn.commit()
    reset_demo(conn, clock)
    reset_demo(conn, clock)
    assert count(conn, "lessons") == 3 and count(conn, "conversations") == 0
    assert get_demo_flag(conn, "schedule_down") is False


def test_new_id_has_prefix():
    assert re.fullmatch(r"drf_[0-9a-f]{12}", new_id("drf"))
