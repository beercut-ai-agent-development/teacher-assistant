import pytest
from fastapi.testclient import TestClient

from app.agent.tools import SEARCH_LIMIT
from app.api.main import create_app
from app.config import Settings
from app.db.connection import connect
from app.demo.flags import set_demo_flag
from app.llm.client import ScriptedLLM
from app.sources.materials import MaterialsStore
from app.sources.schedule import SourceUnavailable


def test_seed_ingests_documents(conn, clock):
    store = MaterialsStore(conn, clock)
    assert {(d.course_id, d.slug) for d in store.list_documents(["db", "da"])} == {
        ("db", "praktika-4"),
        ("db", "lekciya-4"),
        ("db", "metodichka"),
        ("da", "praktikum"),
    }
    assert store.list_documents(["da"])[0].slug == "praktikum"


def test_join_question_hits_both_courses(conn, clock):  # S2, first half
    hits = MaterialsStore(conn, clock).search(
        course_ids=["db", "da"], query="Что сдавать по JOIN?", limit=10
    )
    assert {h.course_id for h in hits} == {"db", "da"}


def test_join_submission_in_data_analysis_is_csv(conn, clock):  # S2, second half
    top = MaterialsStore(conn, clock).search(course_ids=["da"], query="Что сдавать по JOIN?")[0]
    assert top.anchor == "da/praktikum#tema-4-sql-join" and "CSV" in top.text
    assert top.ref().title == "Практикум по курсу «Анализ данных» — Тема 4. SQL JOIN"


def test_join_question_in_databases_finds_the_submission_format(conn, clock):
    hits = MaterialsStore(conn, clock).search(course_ids=["db"], query="Что сдавать по JOIN?")
    assert "db/praktika-4#format-sdachi" in [h.anchor for h in hits[:3]]


@pytest.mark.parametrize(
    "query",
    ["что такое LEFT JOIN", "Объясни LEFT JOIN подробнее", "Расскажи, пожалуйста, про LEFT JOIN"],
)
def test_the_words_of_the_question_do_not_pick_the_section(conn, clock, query):
    """«такое» shares the stem «так» with «так, чтобы» of the aggregation section, and that rare
    stem outranked «left join»."""
    hits = MaterialsStore(conn, clock).search(course_ids=["db"], query=query)
    assert hits[0].anchor == "db/lekciya-4#left-join"


def test_criteria_section_is_found(conn, clock):  # S3, S10
    hits = MaterialsStore(conn, clock).search(
        course_ids=["db"], query="критерии и шкала практики по JOIN"
    )
    assert "db/praktika-4#kriterii-i-shkala" in [h.anchor for h in hits[:3]]
    section = MaterialsStore(conn, clock).get_section("db/praktika-4#kriterii-i-shkala")
    assert "шкала 6 + 4" in section.text and section.section_title == "Критерии и шкала"


@pytest.mark.parametrize(
    "query",
    [
        "как оценивается практика 4 по базам данных",
        "Как оценивается практика 4 и какой у неё срок сдачи",
        "оценка практики 4",
        "оценивание практики 4",
        "как оценить практику 4",
        "какие критерии у практики 4",
    ],
)
def test_a_grading_question_finds_the_criteria_section(conn, clock, query):
    hits = MaterialsStore(conn, clock).search(course_ids=["db"], query=query, limit=SEARCH_LIMIT)
    assert "db/praktika-4#kriterii-i-shkala" in [h.anchor for h in hits]


@pytest.mark.parametrize(
    "query",
    [
        "как оценивается практика 4 по базам данных",
        "сколько баллов за практику 4",
        "какие критерии у практики 4",
    ],
)
def test_the_practices_own_scale_outranks_the_general_grading_rule(conn, clock, query):
    # The answer without the model is written from the first hit.
    hits = MaterialsStore(conn, clock).search(course_ids=["db"], query=query, limit=SEARCH_LIMIT)
    assert hits[0].anchor == "db/praktika-4#kriterii-i-shkala"


def test_a_grading_and_deadline_question_keeps_the_deadline_section(conn, clock):
    hits = MaterialsStore(conn, clock).search(
        course_ids=["db"],
        query="Как оценивается практика 4 и какой у неё срок сдачи",
        limit=SEARCH_LIMIT,
    )
    anchors = [h.anchor for h in hits]
    assert "db/metodichka#sroki" in anchors and "db/praktika-4#kriterii-i-shkala" in anchors


def test_grading_stems_come_after_the_capped_query_stems(conn, clock):
    store = MaterialsStore(conn, clock)
    fillers = " ".join(f"zz{n}" for n in range(18))
    # 20 stems of the query's own: the added grading stems do not push «JOIN» out.
    hits = store.search(course_ids=["db"], query=f"оценка {fillers} JOIN", limit=50)
    assert "db/lekciya-4#inner-join" in [h.anchor for h in hits]  # matched by «JOIN» alone
    # A grading word past the cap is dropped and brings no group with it.
    assert store.search(course_ids=["db"], query=f"{fillers} zz18 zz19 оценка") == []


def test_search_respects_course_scope_and_empty_inputs(conn, clock):
    store = MaterialsStore(conn, clock)
    assert all(h.course_id == "da" for h in store.search(course_ids=["da"], query="JOIN"))
    assert store.search(course_ids=[], query="JOIN") == []
    assert store.search(course_ids=["db"], query="?!") == []
    assert store.search(course_ids=["db"], query="квантовая хромодинамика") == []


def test_code_fences_are_not_headings(conn, clock):
    section = MaterialsStore(conn, clock).get_section("db/lekciya-4#inner-join")
    assert "INNER JOIN customers" in section.text


@pytest.mark.parametrize(
    ("opening", "inner", "closing"),
    [("```", "~~~", "```"), ("~~~", "```", "~~~"), ("````", "```", "````")],
)
def test_a_fence_closes_only_on_its_own_character_and_length(conn, clock, opening, inner, closing):
    store = MaterialsStore(conn, clock)
    markdown = f"## Код\n\n{opening}\n{inner}\n## Не раздел\n{closing}\n\n## После\n\nТекст."
    anchors = store.upsert_document(
        course_id="db", slug="kod", title="Код", kind="note", markdown=markdown
    )
    assert anchors == ["db/kod#kod", "db/kod#posle"]
    assert "## Не раздел" in store.get_section("db/kod#kod").text


def test_search_limit_is_clamped_and_the_query_keeps_20_stems(conn, clock):
    store = MaterialsStore(conn, clock)
    many = "\n\n".join(f"## Раздел {n}\n\nJOIN номер {n}." for n in range(60))
    store.upsert_document(course_id="db", slug="mnogo", title="Много", kind="note", markdown=many)
    assert len(store.search(course_ids=["db"], query="JOIN", limit=-1)) == 1
    assert len(store.search(course_ids=["db"], query="JOIN", limit=0)) == 1
    assert len(store.search(course_ids=["db"], query="JOIN", limit=1000)) == 50
    fillers = " ".join(f"zz{n}" for n in range(20))
    assert store.search(course_ids=["db"], query=f"{fillers} JOIN") == []
    assert store.search(course_ids=["db"], query=f"JOIN {fillers}") != []


def test_get_and_put_document(conn, clock):
    store = MaterialsStore(conn, clock)
    assert store.get_document("db", "net-takogo") is None
    anchors = store.put_document(
        course_id="db", slug="zametka", title="Заметка", kind="note", markdown="## Раздел\n\nТ."
    )
    assert anchors == ["db/zametka#razdel"] and not conn.in_transaction
    doc = store.get_document("db", "zametka")
    assert (doc.course_id, doc.slug, doc.title, doc.kind) == ("db", "zametka", "Заметка", "note")
    assert doc.markdown == "## Раздел\n\nТ."


def test_upsert_replaces_sections_and_keeps_stable_anchors(conn, clock):
    store = MaterialsStore(conn, clock)
    md = store.get_markdown("db", "metodichka") + "\n\n## Новое правило\n\nСдавать отчёт в PDF.\n"
    anchors = store.upsert_document(
        course_id="db", slug="metodichka", title="Методичка", kind="guide", markdown=md
    )
    assert "db/metodichka#sroki" in anchors and "db/metodichka#novoe-pravilo" in anchors
    assert store.search(course_ids=["db"], query="отчёт PDF")[0].anchor == (
        "db/metodichka#novoe-pravilo"
    )
    store.upsert_document(
        course_id="db",
        slug="metodichka",
        title="Методичка",
        kind="guide",
        markdown="# Методичка\n\n## Сроки\n\nТекст.\n",
    )
    assert store.get_section("db/metodichka#novoe-pravilo") is None
    assert store.search(course_ids=["db"], query="отчёт PDF") == []


def test_materials_down_raises(conn, clock):
    set_demo_flag(conn, "materials_down", True)
    with pytest.raises(SourceUnavailable):
        MaterialsStore(conn, clock).search(course_ids=["db"], query="JOIN")


def test_document_sections_are_in_document_order(conn, clock):
    store = MaterialsStore(conn, clock)
    assert [s.anchor for s in store.document_sections("db", "praktika-4")] == [
        "db/praktika-4#intro",
        "db/praktika-4#celi",
        "db/praktika-4#uchebnaya-baza",
        "db/praktika-4#zadanie",
        "db/praktika-4#format-sdachi",
        "db/praktika-4#kriterii-i-shkala",
    ]
    zadanie = store.document_sections("db", "praktika-4")[3]
    assert zadanie == store.get_section("db/praktika-4#zadanie")
    assert store.document_sections("db", "no-such-document") == []


def test_document_sections_respect_the_materials_down_flag(conn, clock):
    set_demo_flag(conn, "materials_down", True)
    with pytest.raises(SourceUnavailable):
        MaterialsStore(conn, clock).document_sections("db", "praktika-4")


def test_intro_section_is_titled_as_the_document(conn, clock):
    store = MaterialsStore(conn, clock)
    intro = store.get_section("db/praktika-4#intro")
    assert intro.ref().title == "Практика 4. Соединения таблиц (JOIN)"
    hit = store.search(course_ids=["db"], query="JOIN", limit=5)[0]
    assert hit.anchor == "db/praktika-4#intro"
    assert hit.ref().title == "Практика 4. Соединения таблиц (JOIN)"
    task = store.get_section("db/praktika-4#zadanie")
    assert task.ref().title == "Практика 4. Соединения таблиц (JOIN) — Задание"


def test_an_index_of_another_stemming_version_is_rebuilt_at_start(tmp_path, clock):
    def start():
        settings = Settings(
            _env_file=None, db_path=tmp_path / "old.db", stand_now="2026-12-02T08:00:00+09:00"
        )
        TestClient(create_app(settings, llm=ScriptedLLM([])))

    start()
    conn = connect(tmp_path / "old.db")
    with conn:  # an index written by an older stemmer: «сдачи» kept as «сдач»
        conn.execute("UPDATE sections_fts SET body_stems = replace(body_stems, 'сда', 'сдач')")
        conn.execute("UPDATE sections_fts SET title_stems = replace(title_stems, 'сда', 'сдач')")
        conn.execute("UPDATE search_index SET value = 'old' WHERE key = 'stem_version'")
    store = MaterialsStore(conn, clock)
    hits = store.search(course_ids=["db"], query="Что сдавать по JOIN?")
    assert "db/praktika-4#format-sdachi" not in [h.anchor for h in hits[:3]]
    start()
    hits = store.search(course_ids=["db"], query="Что сдавать по JOIN?")
    assert "db/praktika-4#format-sdachi" in [h.anchor for h in hits[:3]]
    conn.close()
