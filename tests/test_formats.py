from app.agent import formats
from app.sources.materials import Section


def _section(anchor, document, title, text):
    return Section(
        anchor=anchor,
        course_id="db",
        document_slug=anchor.split("/")[1].split("#")[0],
        document_title=document,
        section_title=title,
        text=text,
    )


SQL = _section("db/p4#f", "Практика 4", "Формат сдачи", "Один SQL-файл.")
PDF = _section("db/d4#f", "Дополнение к практике 4", "Формат сдачи", "Только PDF.")
INTRO = _section("db/p4#intro", "Практика 4", "Практика 4", "Занятие по JOIN.")


def test_pair_key_is_the_sorted_anchors():
    assert formats.pair_key(["db/p4#f", "db/d4#f"]) == "db/d4#f|db/p4#f"


def test_the_lookup_finds_a_pair_outside_the_given_sections():
    queries = []

    def search(course_id, query):
        queries.append((course_id, query))
        return [SQL, INTRO]

    assert formats.conflicts([PDF, INTRO], search) == [(PDF, SQL)]
    # One lookup per section that names a format; INTRO names none.
    assert queries == [("db", "формат сдачи Дополнение к практике 4")]


def test_a_stored_choice_replaces_the_rejected_section():
    settled, open_pair = formats.settle(
        [(SQL, PDF)], {formats.pair_key([SQL.anchor, PDF.anchor]): PDF.anchor}, lambda a: None
    )
    assert open_pair is None
    assert [s.anchor for s in settled.kept([INTRO, SQL, PDF])] == [INTRO.anchor, PDF.anchor]
    assert settled.override(SQL) == PDF and settled.override(PDF) is None
    assert settled.titles() == ["Дополнение к практике 4 — Формат сдачи"]


def test_a_pair_without_a_choice_stays_open():
    settled, open_pair = formats.settle([(SQL, PDF)], {"x|y": "x"}, lambda a: None)
    assert open_pair == (SQL, PDF) and settled.kept([SQL]) == [SQL]
