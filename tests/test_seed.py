import re
from datetime import date

from app.agent.deps import build_deps
from app.agent.grounding import stated_dates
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


def test_guide_has_the_ported_sections_and_db_materials_state_no_date(conn):
    titles = {
        row["title"]
        for row in conn.execute(
            "SELECT title FROM sections WHERE course_id = 'db' AND document_slug = 'metodichka'"
        )
    }
    assert {"Подготовка к практике 4", "Практика по агрегации"} <= titles
    today = date(2026, 12, 2)
    for row in conn.execute("SELECT anchor, text FROM sections WHERE course_id = 'db'"):
        assert stated_dates(row["text"], today) == set(), row["anchor"]


def test_reset_wipes_submissions_and_files(conn, clock):
    deps = build_deps(conn, clock)
    deps.submissions.create(teacher_id="teacher-demo", name="w.sql", text="SELECT 1;")
    deps.files.create(
        teacher_id="teacher-demo", course_id="db", name="s.pptx", kind="pptx", content=b"PK"
    )
    reset_demo(conn, clock)
    assert count(conn, "submissions") == 0 and count(conn, "files") == 0
