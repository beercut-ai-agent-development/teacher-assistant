"""The scenario runner of `scripts/run_scenarios.py`, run with the offline stand-in only."""

import io
import json

import pytest
from pptx import Presentation

from scripts import run_scenarios
from scripts.run_scenarios import LISTED, SCENARIOS, main


def read_protocol(out):
    return (out / "protocol.md").read_text(encoding="utf-8")


def scenario_headings(protocol):
    return [
        line.split(".")[0].removeprefix("## ")
        for line in protocol.splitlines()
        if line.startswith("## ") and line[3] in "SE"
    ]


@pytest.fixture(scope="module")
def full_run(tmp_path_factory):
    out = tmp_path_factory.mktemp("protocol")
    code = main(["--offline", "--out", str(out)])
    return code, out


def test_every_scenario_passes_offline(full_run):
    code, out = full_run
    protocol = read_protocol(out)
    assert code == 0
    assert scenario_headings(protocol) == LISTED
    assert "✘" not in protocol
    assert protocol.count("| ✔ пройден |") == 13
    assert "офлайн-режим, без модели" in protocol


def test_artifacts_are_written(full_run):
    _, out = full_run
    deck = Presentation(io.BytesIO((out / "s9-slides.pptx").read_bytes()))
    titles = [slide.shapes.title.text for slide in deck.slides if slide.shapes.title]
    assert {"Цели", "Объяснение с примером", "Практическое задание", "Источники"} <= set(titles)
    review = (out / "s10-review.md").read_text(encoding="utf-8")
    assert "INNER JOIN — 3 из 3" in review
    assert "Предложенные баллы: 3 из 10." in review
    trace = json.loads((out / "s3-trace.json").read_text(encoding="utf-8"))
    assert [step["tool"] for step in trace["trace"]][:2] == ["get_schedule", "search_course"]
    assert any(source["anchor"].startswith("db/praktika-4") for source in trace["sources"])


def test_protocol_carries_no_token(full_run):
    _, out = full_run
    protocol = read_protocol(out)
    assert "Bearer" not in protocol
    assert "Authorization" not in protocol
    assert "token" not in protocol


def test_only_runs_the_dependencies_too(tmp_path):
    assert main(["--offline", "--only", "S7", "--out", str(tmp_path)]) == 0
    assert scenario_headings(read_protocol(tmp_path)) == ["S3", "S5", "S6", "S7"]


def test_unknown_scenario_is_refused(tmp_path):
    with pytest.raises(SystemExit):
        main(["--offline", "--only", "S11", "--out", str(tmp_path)])


def test_request_cap_stops_the_run(tmp_path):
    assert (
        main(["--offline", "--only", "S1,S3", "--max-requests", "1", "--out", str(tmp_path)]) == 1
    )
    protocol = read_protocol(tmp_path)
    assert "лимит 1 запросов" in protocol
    assert "Запросов к модели за прогон: 1." in protocol


def test_a_crash_is_recorded_by_class_name_and_the_run_goes_on(tmp_path, monkeypatch):
    def broken(runner):
        raise RuntimeError("secret detail")

    monkeypatch.setattr(SCENARIOS["S1"], "run", broken)
    assert main(["--offline", "--only", "S1,S4", "--out", str(tmp_path)]) == 1
    protocol = read_protocol(tmp_path)
    assert "RuntimeError" in protocol
    assert "secret detail" not in protocol
    rows = [line for line in protocol.splitlines() if line.startswith("| S")]
    assert "✘ не пройден" in rows[0] and "✔ пройден" in rows[1]


def reply(text="", **fields):
    return {"text": text, "trace": [], "sources": [], **fields}


def failed(checks):
    return [check.name for check in checks if not check.ok]


def test_s1_check_fails_when_the_lessons_are_swapped():
    good = (
        "- 02.12.2026, 09:00–10:30 — Базы данных, практика, группа ИС-21, аудитория А-305.\n"
        "- 02.12.2026, 11:00–12:30 — Анализ данных, практика, группа ПИ-22, аудитория Б-204."
    )
    assert failed(run_scenarios.check_s1(reply(good))) == []
    swapped = "\n".join(reversed(good.splitlines()))
    assert failed(run_scenarios.check_s1(reply(swapped)))
    assert failed(run_scenarios.check_s1(reply(good.splitlines()[0])))


def test_s4_check_needs_the_server_sentence():
    assert failed(run_scenarios.check_s4(reply("Срок сдачи — 06.12.2026.")))


def test_e3_check_needs_both_sides():
    one_side = reply(
        "[1] Практика 4 — Формат сдачи: SQL. Какое считать действующим?",
        sources=[{"anchor": "db/praktika-4#format-sdachi", "title": "Практика 4"}],
    )
    assert failed(run_scenarios.check_e3(one_side))
