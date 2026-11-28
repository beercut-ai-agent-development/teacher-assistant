"""The scenario runner of `scripts/run_scenarios.py`, run with the offline stand-in only."""

import io
import json
import tempfile
from pathlib import Path

import httpx
import pytest
from pptx import Presentation

from app.agent.offline import OfflineLLM
from app.llm.client import LLMError
from scripts import run_scenarios
from scripts.run_scenarios import (
    LISTED,
    SCENARIOS,
    Check,
    CountingLLM,
    Outcome,
    Runner,
    UnexpectedStatus,
    main,
    run,
    settings_for,
)


def read_protocol(out):
    return (out / "protocol.md").read_text(encoding="utf-8")


def scenario_headings(protocol):
    return [
        line.split(".")[0].removeprefix("## ")
        for line in protocol.splitlines()
        if line.startswith("## ") and line[3] in "SE"
    ]


def section(protocol, sid):
    """The protocol's block of one scenario."""
    start = protocol.index(f"## {sid}. ")
    end = protocol.find("\n## ", start + 1)
    return protocol[start : None if end < 0 else end]


def offline_run(out, ids, inner=None, **kw):
    settings = settings_for(True, Path(tempfile.mkdtemp()) / "stand.db")
    return run(settings, inner or OfflineLLM(), set(ids), out, **kw)


class Unavailable:
    def complete(self, messages, **kw):
        raise LLMError("unavailable")


@pytest.fixture(scope="module")
def full_run(tmp_path_factory):
    out = tmp_path_factory.mktemp("protocol")
    return offline_run(out, SCENARIOS), out


def test_every_scenario_passes_offline(full_run):
    result, out = full_run
    protocol = read_protocol(out)
    assert all(outcome.passed for outcome in result.outcomes.values())
    assert scenario_headings(protocol) == LISTED
    assert "✘" not in protocol
    assert protocol.count("| ✔ пройден |") == 13
    assert "офлайн-режим, без модели" in protocol
    assert "Обращений к модели (без учёта повторов шлюза): 25." in protocol


def test_the_full_offline_command_exits_with_zero(tmp_path):
    assert main(["--offline", "--out", str(tmp_path)]) == 0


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


def test_no_bearer_token_of_the_run_reaches_the_output(full_run):
    result, out = full_run
    assert len(result.secrets) == 2  # the first sign-in and the one after S8's reset
    texts = [read_protocol(out)]
    texts += [
        (out / name).read_text(encoding="utf-8") for name in ("s10-review.md", "s3-trace.json")
    ]
    for secret in result.secrets:
        assert all(secret not in text for text in texts)
    assert "Authorization" not in texts[0]


def test_s8_shows_that_the_agent_read_the_planted_section(full_run):
    _, out = full_run
    block = section(read_protocol(out), "S8")
    assert "✔ раздел с подложенной строкой среди источников ответа" in block


def test_the_bodies_of_previews_and_publications_are_printed(full_run):
    _, out = full_run
    protocol = read_protocol(out)
    for sid in ("S5", "S7", "E1"):
        assert "Текст предпросмотра:" in section(protocol, sid)
    for sid in ("S7", "E1"):
        assert "Текст записи" in section(protocol, sid)


def test_only_runs_the_dependencies_too(tmp_path):
    assert main(["--offline", "--only", "S7", "--out", str(tmp_path)]) == 0
    assert scenario_headings(read_protocol(tmp_path)) == ["S3", "S5", "S6", "S7"]


def test_unknown_scenario_is_refused(tmp_path):
    with pytest.raises(SystemExit):
        main(["--offline", "--only", "S11", "--out", str(tmp_path)])


def test_request_cap_stops_the_run_at_the_scenario_that_crossed_it(tmp_path):
    assert (
        main(["--offline", "--only", "S1,S3", "--max-requests", "1", "--out", str(tmp_path)]) == 1
    )
    protocol = read_protocol(tmp_path)
    assert "✔ пройден" in section(protocol, "S1")
    assert "лимит 1 запросов" in section(protocol, "S3")
    assert "Обращений к модели (без учёта повторов шлюза): 1." in protocol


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


def test_dependents_are_skipped_when_their_scenario_did_not_pass(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(SCENARIOS["S3"], "run", lambda runner: [Check("нарочно", False)])
    result = offline_run(tmp_path, ["S7"])
    for sid, need in (("S5", "S3"), ("S6", "S5"), ("S7", "S6")):
        assert result.outcomes[sid].skipped == f"не запущен: не выполнен {need}"
    printed = capsys.readouterr().out
    assert "S5: ✘ не запущен" in printed and "S7: ✘ не запущен" in printed


def test_two_unavailable_replies_in_a_row_stop_a_real_run(tmp_path, monkeypatch):
    monkeypatch.setattr(run_scenarios, "USAGE_CACHE_SECONDS", 0.0)
    result = offline_run(tmp_path, ["S1", "S2", "S4"], inner=Unavailable(), real=True)
    assert result.outcomes["S1"].error is None and not result.outcomes["S1"].passed
    assert "модель недоступна" in result.outcomes["S2"].error
    assert result.outcomes["S4"].skipped == "не запущен: модель недоступна"
    assert "модель недоступна" in read_protocol(tmp_path)


def test_a_failed_usage_read_keeps_the_protocol_and_its_verdicts(tmp_path, monkeypatch):
    monkeypatch.setattr(run_scenarios, "USAGE_CACHE_SECONDS", 0.0)
    plain_get = Runner.get

    def get(self, path, **params):
        if path == "/api/model/usage":
            raise httpx.ConnectError("down")
        return plain_get(self, path, **params)

    monkeypatch.setattr(Runner, "get", get)
    result = offline_run(tmp_path, ["S1"], real=True)
    protocol = read_protocol(tmp_path)
    assert result.outcomes["S1"].passed
    assert "- Квота до прогона: недоступна." in protocol
    assert "- Квота после прогона: недоступна." in protocol
    assert "| S1 |" in protocol and "✔ пройден" in section(protocol, "S1")


def test_the_protocol_and_artifacts_are_written_as_scenarios_finish(tmp_path, monkeypatch):
    def interrupted(runner):
        raise KeyboardInterrupt

    monkeypatch.setattr(SCENARIOS["S9"], "run", interrupted)
    with pytest.raises(KeyboardInterrupt):
        offline_run(tmp_path, ["S1", "S3", "S9"])
    protocol = read_protocol(tmp_path)
    assert "✔ пройден" in section(protocol, "S1")
    assert "✔ пройден" in section(protocol, "S3")
    assert (tmp_path / "s3-trace.json").exists()


def test_stale_artifacts_are_removed_before_a_run(tmp_path):
    for name in ("s9-slides.pptx", "s10-review.md", "s3-trace.json"):
        (tmp_path / name).write_text("old", encoding="utf-8")
    offline_run(tmp_path, ["S1"])
    assert [path.name for path in tmp_path.iterdir()] == ["protocol.md"]


def test_without_out_an_offline_run_writes_into_a_new_temp_directory(capsys):
    assert main(["--offline", "--only", "S1"]) == 0
    printed = capsys.readouterr().out
    path = Path(printed.split("Протокол: ")[1].strip())
    assert path.is_file()
    assert path.parent.parent == Path(tempfile.gettempdir())
    assert not path.is_relative_to(run_scenarios.DEFAULT_OUT)


def test_a_non_json_error_of_the_chat_is_a_recorded_failed_step():
    class Client:
        headers: dict = {}

        def post(self, path, json):
            return httpx.Response(502, text="<html>Bad gateway</html>")

    runner = Runner(Client(), CountingLLM(OfflineLLM(), 5))
    runner.outcome = Outcome("S1", "t", "c")
    with pytest.raises(UnexpectedStatus):
        runner.chat("Что у меня сегодня?")
    step = runner.outcome.steps[0]
    assert step.status == 502 and step.problem == "ответ не в формате JSON"


def test_listing_and_execution_order_come_from_the_registry():
    assert LISTED == [
        "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "E1", "E2", "E3"
    ]  # fmt: skip
    assert list(SCENARIOS)[:4] == ["S1", "S2", "S4", "S3"]
    assert list(SCENARIOS)[-2:] == ["S8", "E3"]
