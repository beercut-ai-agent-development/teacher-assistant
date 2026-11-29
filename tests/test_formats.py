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


ZIP = _section("db/z4#f", "Ещё дополнение к практике 4", "Формат сдачи", "Только ZIP.")
BY_ANCHOR = {s.anchor: s for s in (SQL, PDF, ZIP, INTRO)}


def _choices(*chosen_over):
    """{pair key: chosen} for (chosen, rejected) pairs, stored in this order."""
    return {formats.pair_key([c.anchor, r.anchor]): c.anchor for c, r in chosen_over}


def _settle(sections, choices, found=()):
    return formats.settle(sections, lambda course_id, query: list(found), choices, BY_ANCHOR.get)


def test_the_lookup_finds_a_pair_outside_the_given_sections():
    queries = []

    def search(course_id, query):
        queries.append((course_id, query))
        return [SQL, INTRO]

    _, open_pair = formats.settle([PDF, INTRO], search, {}, BY_ANCHOR.get)
    assert open_pair == (PDF, SQL)
    # One lookup per section that names a format; INTRO names none.
    assert queries == [("db", "формат сдачи Дополнение к практике 4")]


def test_a_stored_choice_replaces_the_rejected_section():
    settled, open_pair = _settle([SQL, PDF], _choices((PDF, SQL)), found=[SQL, PDF])
    assert open_pair is None
    assert [s.anchor for s in settled.kept([INTRO, SQL, PDF])] == [INTRO.anchor, PDF.anchor]
    assert settled.override(SQL) == PDF and settled.override(PDF) is None
    assert settled.titles() == ["Дополнение к практике 4 — Формат сдачи"]


def test_a_pair_without_a_choice_stays_open():
    settled, open_pair = _settle([SQL, PDF], {"x|y": "x"})
    assert open_pair == (SQL, PDF) and settled.kept([SQL]) == [SQL]


def test_a_new_section_is_compared_with_the_chosen_one():
    _, open_pair = _settle([SQL], _choices((PDF, SQL)), found=[SQL, PDF, ZIP])
    assert open_pair == (PDF, ZIP)


def test_a_chain_of_choices_never_brings_a_rejected_section_back():
    # A over B, then B over C: neither B nor C comes back.
    settled, open_pair = _settle([ZIP, SQL], _choices((SQL, PDF), (PDF, ZIP)), [SQL, PDF, ZIP])
    assert open_pair is None and [s.anchor for s in settled.kept([ZIP, PDF])] == [SQL.anchor]
    # A over B, then C over A: C is kept.
    settled, open_pair = _settle([SQL, PDF], _choices((SQL, PDF), (ZIP, SQL)), [SQL, PDF, ZIP])
    assert open_pair is None and [s.anchor for s in settled.kept([SQL, PDF])] == [ZIP.anchor]


def test_a_cycle_of_choices_stops_at_the_last_chosen():
    choices = _choices((SQL, PDF), (PDF, ZIP), (ZIP, SQL))  # PDF→SQL, ZIP→PDF, SQL→ZIP
    settled, _ = _settle([SQL], choices)
    assert [s.anchor for s in settled.kept([SQL])] == [PDF.anchor]
