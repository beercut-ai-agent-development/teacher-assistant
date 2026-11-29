import sqlite3
import threading
from datetime import datetime

import pytest

from app.access import AccessDenied, AccessService
from app.clock import TZ, FixedClock
from app.db.connection import TransactionAlreadyOpen, connect, init_schema
from app.demo.seed import reset_demo
from app.drafts import DraftKind, DraftService
from app.publication import PublicationError, PublicationService

DEADLINE = datetime(2026, 12, 6, 18, 0, tzinfo=TZ)


@pytest.fixture
def svc(conn, clock):
    access = AccessService(conn)
    drafts = DraftService(conn, clock, access)
    return drafts, PublicationService(conn, clock, access, drafts)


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


def test_assignment_needs_deadline_announcement_does_not(svc):
    drafts, pub = svc
    with pytest.raises(PublicationError) as e:
        pub.prepare(draft_id=make_assignment(drafts, deadline=None).id, teacher_id="teacher-demo")
    assert e.value.code == "deadline_required"
    ann = drafts.create(
        teacher_id="teacher-demo",
        course_id="db",
        group_id="ИС-21",
        kind=DraftKind.ANNOUNCEMENT,
        title="Перенос",
        body="Текст",
    )
    assert pub.prepare(draft_id=ann.id, teacher_id="teacher-demo").status == "pending"


def test_preview_shows_everything_and_publishes_nothing(svc):  # S5
    drafts, pub = svc
    p = pub.prepare(draft_id=make_assignment(drafts).id, teacher_id="teacher-demo")
    assert (p.course_title, p.group_id, p.body, p.deadline) == (
        "Базы данных",
        "ИС-21",
        "Два запроса",
        DEADLINE,
    )
    assert p.version == 1 and pub.count_publications() == 0


def test_cancel_edit_then_old_confirmation_publishes_nothing(svc):  # S6
    drafts, pub = svc
    d = make_assignment(drafts)
    p = pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    assert pub.cancel(preview_id=p.id, teacher_id="teacher-demo").status == "cancelled"
    drafts.update(draft_id=d.id, teacher_id="teacher-demo", body="Два запроса и пояснение")
    with pytest.raises(PublicationError) as e:
        pub.confirm(preview_id=p.id, teacher_id="teacher-demo")
    assert e.value.code == "stale_confirmation" and e.value.details["current_version"] == 2
    assert pub.count_publications() == 0


def test_edit_alone_makes_pending_preview_stale(svc):
    drafts, pub = svc
    d = make_assignment(drafts)
    p = pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    drafts.update(
        draft_id=d.id, teacher_id="teacher-demo", deadline=datetime(2026, 12, 7, 18, 0, tzinfo=TZ)
    )
    assert pub.get_preview(preview_id=p.id, teacher_id="teacher-demo").status == "stale"
    with pytest.raises(PublicationError) as e:
        pub.confirm(preview_id=p.id, teacher_id="teacher-demo")
    assert e.value.code == "stale_confirmation" and pub.count_publications() == 0


def test_confirm_twice_creates_exactly_one_record(svc):  # S7
    drafts, pub = svc
    p = pub.prepare(draft_id=make_assignment(drafts).id, teacher_id="teacher-demo")
    first = pub.confirm(preview_id=p.id, teacher_id="teacher-demo")
    second = pub.confirm(preview_id=p.id, teacher_id="teacher-demo")
    assert first.created is True and second.created is False
    assert first.publication.id == second.publication.id
    assert first.publication.id.startswith("pub_")
    (record,) = pub.list_publications(teacher_id="teacher-demo")
    assert (record.group_id, record.body, record.deadline, record.course_id) == (
        "ИС-21",
        "Два запроса",
        DEADLINE,
        "db",
    )
    assert pub.count_publications() == 1


def test_publishing_same_version_again_is_refused(svc):
    drafts, pub = svc
    d = make_assignment(drafts)
    done = pub.confirm(
        preview_id=pub.prepare(draft_id=d.id, teacher_id="teacher-demo").id,
        teacher_id="teacher-demo",
    )
    with pytest.raises(PublicationError) as e:
        pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    assert e.value.code == "already_published"
    assert e.value.details["publication_id"] == done.publication.id


def test_new_preview_supersedes_previous(svc):
    drafts, pub = svc
    d = make_assignment(drafts)
    old = pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    new = pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    with pytest.raises(PublicationError):
        pub.confirm(preview_id=old.id, teacher_id="teacher-demo")
    assert pub.confirm(preview_id=new.id, teacher_id="teacher-demo").created
    assert pub.count_publications() == 1


def test_rights_are_checked_on_the_server(svc):  # R8.2
    drafts, pub = svc
    guest_draft = drafts.create(
        teacher_id="teacher-guest",
        course_id="da",
        group_id="ПИ-22",
        kind=DraftKind.ANNOUNCEMENT,
        title="t",
        body="b",
    )
    with pytest.raises(AccessDenied) as e1:
        pub.prepare(draft_id=guest_draft.id, teacher_id="teacher-guest")
    assert e1.value.code == "publish_forbidden"
    with pytest.raises(AccessDenied):
        drafts.create(
            teacher_id="teacher-guest",
            course_id="db",
            kind=DraftKind.ANNOUNCEMENT,
            title="t",
            body="b",
        )
    p = pub.prepare(draft_id=make_assignment(drafts).id, teacher_id="teacher-demo")
    with pytest.raises(PublicationError) as e2:
        pub.confirm(preview_id=p.id, teacher_id="teacher-guest")
    assert e2.value.code == "preview_not_found" and pub.count_publications() == 0


@pytest.mark.parametrize("kind", [DraftKind.LESSON_PLAN, DraftKind.FEEDBACK])
def test_plans_and_feedback_are_never_publishable(svc, kind):  # S10 "stays a draft"
    drafts, pub = svc
    d = drafts.create(
        teacher_id="teacher-demo", course_id="db", group_id="ИС-21", kind=kind, title="t", body="b"
    )
    with pytest.raises(PublicationError) as e:
        pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    assert e.value.code == "not_publishable"


def test_group_and_past_deadline_are_rejected(svc, clock):
    drafts, pub = svc
    with pytest.raises(PublicationError) as e1:
        pub.prepare(draft_id=make_assignment(drafts, group=None).id, teacher_id="teacher-demo")
    assert e1.value.code == "group_required"
    with pytest.raises(PublicationError) as e2:
        pub.prepare(
            draft_id=make_assignment(drafts, deadline=clock.now()).id, teacher_id="teacher-demo"
        )
    assert e2.value.code == "deadline_in_past"


def test_confirm_after_the_deadline_passed_is_refused_and_keeps_the_preview(svc, conn):
    drafts, pub = svc
    p = pub.prepare(draft_id=make_assignment(drafts).id, teacher_id="teacher-demo")
    later = FixedClock(DEADLINE)  # the deadline is no longer in the future
    access = AccessService(conn)
    late = PublicationService(conn, later, access, DraftService(conn, later, access))
    with pytest.raises(PublicationError) as e:
        late.confirm(preview_id=p.id, teacher_id="teacher-demo")
    assert e.value.code == "deadline_in_past"
    assert late.count_publications() == 0 and not conn.in_transaction
    assert late.get_preview(preview_id=p.id, teacher_id="teacher-demo").status == "pending"


def test_concurrent_confirms_create_one_record(tmp_path, clock):  # Review Focus 1
    db_path = tmp_path / "concurrent.db"
    setup = connect(db_path)
    init_schema(setup)
    reset_demo(setup, clock)
    access = AccessService(setup)
    drafts = DraftService(setup, clock, access)
    preview = PublicationService(setup, clock, access, drafts).prepare(
        draft_id=make_assignment(drafts).id, teacher_id="teacher-demo"
    )

    threads_count = 8
    barrier = threading.Barrier(threads_count, timeout=10)
    results = []
    errors = []
    lock = threading.Lock()

    def worker():
        conn = connect(db_path)
        try:
            thread_access = AccessService(conn)
            service = PublicationService(
                conn, clock, thread_access, DraftService(conn, clock, thread_access)
            )
            barrier.wait()
            result = service.confirm(preview_id=preview.id, teacher_id="teacher-demo")
            with lock:
                results.append(result)
        except BaseException as exc:  # noqa: BLE001 - collected and asserted below
            with lock:
                errors.append(exc)
        finally:
            conn.close()

    threads = [threading.Thread(target=worker) for _ in range(threads_count)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert errors == []
    assert len(results) == threads_count
    assert len({r.publication.id for r in results}) == 1
    assert sum(r.created for r in results) == 1
    assert PublicationService(setup, clock, access, drafts).count_publications() == 1
    setup.close()


def test_open_caller_transaction_is_reported_not_swallowed(svc, conn):
    drafts, pub = svc
    d = make_assignment(drafts)
    conn.execute("INSERT INTO demo_flags (key, value) VALUES ('caller_work', 'true')")
    assert conn.in_transaction
    with pytest.raises(TransactionAlreadyOpen):
        pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    # The caller's transaction is neither committed nor rolled back by the helper.
    assert conn.in_transaction
    assert conn.execute("SELECT 1 FROM demo_flags WHERE key = 'caller_work'").fetchone()
    conn.rollback()
    assert pub.prepare(draft_id=d.id, teacher_id="teacher-demo").status == "pending"


def test_non_unique_integrity_error_propagates(svc, conn):
    drafts, pub = svc
    p = pub.prepare(draft_id=make_assignment(drafts).id, teacher_id="teacher-demo")
    # Remove the teacher row behind the foreign key, so the publication insert hits a
    # FOREIGN KEY failure (not a UNIQUE one) while every earlier check still passes.
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("DELETE FROM teachers WHERE id = 'teacher-demo'")
    conn.commit()
    conn.execute("PRAGMA foreign_keys = ON")
    with pytest.raises(sqlite3.IntegrityError, match="FOREIGN KEY"):
        pub.confirm(preview_id=p.id, teacher_id="teacher-demo")
    assert not conn.in_transaction
    assert pub.count_publications() == 0


def test_unique_hit_from_another_preview_returns_it_and_stales_this_one(svc, conn):
    drafts, pub = svc
    d = make_assignment(drafts)
    old = pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    new = pub.prepare(draft_id=d.id, teacher_id="teacher-demo")
    done = pub.confirm(preview_id=new.id, teacher_id="teacher-demo")
    # Simulate a superseded preview that was never marked stale.
    conn.execute("UPDATE publication_previews SET status = 'pending' WHERE id = ?", (old.id,))
    conn.commit()
    result = pub.confirm(preview_id=old.id, teacher_id="teacher-demo")
    assert result.created is False and result.publication.id == done.publication.id
    assert pub.get_preview(preview_id=old.id, teacher_id="teacher-demo").status == "stale"
    assert pub.count_publications() == 1 and not conn.in_transaction
