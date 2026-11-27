from datetime import datetime

import pytest

from app.access import AccessService
from app.clock import TZ
from app.drafts import DraftKind, DraftNotFound, DraftService
from app.sources.materials import SourceRef

DEADLINE = datetime(2026, 12, 6, 18, 0, tzinfo=TZ)


@pytest.fixture
def svc(conn, clock):
    return DraftService(conn, clock, AccessService(conn)), None


def make_assignment(drafts, deadline=DEADLINE, teacher="teacher-demo", course="db", group="ИС-21"):
    return drafts.create(
        teacher_id=teacher,
        course_id=course,
        group_id=group,
        kind=DraftKind.ASSIGNMENT,
        title="Практика 4",
        body="Два запроса",
        deadline=deadline,
    )


def test_update_versions_only_on_content_change(svc):
    drafts, _ = svc
    d = make_assignment(drafts)
    same = drafts.update(draft_id=d.id, teacher_id="teacher-demo", body="Два запроса")
    assert same.current.version == 1 and same.current.content_hash == d.current.content_hash
    changed = drafts.update(draft_id=d.id, teacher_id="teacher-demo", body="Другое")
    assert changed.current.version == 2 and changed.current.content_hash != d.current.content_hash
    assert drafts.get_version(draft_id=d.id, version=1).body == "Два запроса"
    cleared = drafts.update(draft_id=d.id, teacher_id="teacher-demo", deadline=None)
    assert cleared.current.version == 3 and cleared.current.deadline is None
    assert cleared.current.body == "Другое"


def test_sources_only_update_keeps_version(svc):
    drafts, _ = svc
    d = make_assignment(drafts)
    ref = SourceRef(anchor="db/praktika-4#zadanie", title="Практика 4 — Задание")
    updated = drafts.update(draft_id=d.id, teacher_id="teacher-demo", sources=[ref])
    assert updated.current.version == 1 and updated.current.sources == [ref]


def test_foreign_draft_is_invisible_and_bad_group_rejected(svc):
    drafts, _ = svc
    d = make_assignment(drafts)
    with pytest.raises(DraftNotFound):
        drafts.get(draft_id=d.id, teacher_id="teacher-guest")
    with pytest.raises(ValueError):
        make_assignment(drafts, group="ПИ-22")  # ПИ-22 is not a group of course "db"


def test_naive_deadline_is_yakutsk_and_list_is_newest_first(svc):
    drafts, _ = svc
    a = make_assignment(drafts, deadline=datetime(2026, 12, 6, 18, 0))
    assert a.current.deadline.isoformat() == "2026-12-06T18:00:00+09:00"
    b = drafts.create(
        teacher_id="teacher-demo", course_id="db", kind=DraftKind.LESSON_PLAN, title="t", body="b"
    )
    assert [d.id for d in drafts.list(teacher_id="teacher-demo")][0] == b.id
    assert [d.id for d in drafts.list(teacher_id="teacher-demo", kind=DraftKind.ASSIGNMENT)] == [
        a.id
    ]
