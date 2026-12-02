"""The scenario runner of `scripts/run_scenarios.py`, run with the offline stand-in only."""

import io
import json
import os
import shutil
import stat
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path

import httpx
import pytest
from pptx import Presentation

from app.agent.offline import OfflineLLM
from app.config import Settings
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


def test_s3_names_both_drafts_in_the_reply(full_run):
    result, out = full_run
    checks = {check.name: check for check in result.outcomes["S3"].checks}
    assert checks["в ответе названы оба черновика"].ok
    assert "в ответе названы оба черновика" in section(read_protocol(out), "S3")


def test_the_full_offline_command_exits_with_zero(tmp_path):
    assert main(["--offline", "--out", str(tmp_path)]) == 0


def test_artifacts_are_written(full_run):
    _, out = full_run
    deck = Presentation(io.BytesIO((out / "s9-slides.pptx").read_bytes()))
    titles = [slide.shapes.title.text for slide in deck.slides if slide.shapes.title]
    assert {"Цели", "Объяснение с примером", "Практическое задание", "Источники"} <= set(titles)
    (slide,) = [s for s in deck.slides if s.shapes.title.text == "Объяснение с примером"]
    (example,) = [s for s in slide.shapes if s.has_text_frame and not s.is_placeholder]
    assert example.text_frame.text.startswith("SELECT") and "JOIN" in example.text_frame.text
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
        # A body seen for the first time in a scenario is printed in full, fenced.
        assert "Текст предпросмотра:\n\n```text\n" in section(protocol, sid)
    for sid in ("S7", "E1"):
        # The record carries the previewed text: one pointer line, not a second copy.
        block = section(protocol, sid)
        assert "Текст записи совпадает с текстом предпросмотра выше." in block
        assert "Текст записи:" not in block


def test_e3_names_the_course_and_needs_no_clarification(full_run):
    _, out = full_run
    block = section(read_protocol(out), "E3")
    assert "**Преподаватель:** В каком формате сдавать практику 4 по базам данных?" in block
    assert "**Преподаватель:** Базы данных" not in block
    assert "Запросов к модели: 1." in block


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
    try:
        assert path.is_file()
        assert path.parent.parent == Path(tempfile.gettempdir())
        assert path.parent.name.startswith("scenarios-")
        assert not path.is_relative_to(run_scenarios.DEFAULT_OUT)
    finally:
        shutil.rmtree(path.parent, ignore_errors=True)


EARLIER = {"s9-slides.pptx": b"earlier deck", "s10-review.md": b"earlier review"}


def test_a_run_stopped_by_the_cap_keeps_earlier_artifacts(tmp_path):  # final F4
    for name, data in EARLIER.items():
        (tmp_path / name).write_bytes(data)
    result = offline_run(tmp_path, ["S1", "S3"], max_requests=1)
    assert result.stopped and result.finished
    for name, data in EARLIER.items():
        assert (tmp_path / name).read_bytes() == data


def test_a_run_with_a_skipped_scenario_keeps_earlier_artifacts(tmp_path, monkeypatch):  # F4
    for name, data in EARLIER.items():
        (tmp_path / name).write_bytes(data)
    monkeypatch.setattr(SCENARIOS["S3"], "run", lambda runner: [Check("нарочно", False)])
    result = offline_run(tmp_path, ["S5"])
    assert result.stopped is None and result.outcomes["S5"].skipped
    for name, data in EARLIER.items():
        assert (tmp_path / name).read_bytes() == data


def test_a_written_file_has_the_usual_mode(tmp_path):  # final F4
    umask = os.umask(0)
    os.umask(umask)
    target = tmp_path / "protocol.md"
    run_scenarios.atomic_write(target, b"text")
    assert stat.S_IMODE(target.stat().st_mode) == 0o666 & ~umask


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


def test_an_unfinished_run_says_so_everywhere(tmp_path, monkeypatch):
    monkeypatch.setattr(run_scenarios, "USAGE_CACHE_SECONDS", 0.0)

    def interrupted(runner):
        raise KeyboardInterrupt

    monkeypatch.setattr(SCENARIOS["S9"], "run", interrupted)
    with pytest.raises(KeyboardInterrupt):
        offline_run(tmp_path, ["S1", "S3", "S9", "S10"], real=True)
    protocol = read_protocol(tmp_path)
    assert "- Прогон не завершён: выполнено 2 из 4." in protocol
    assert "- Итог: пройдено 2 из 4, не выполнено 2." in protocol
    rows = {line.split(" | ")[0]: line for line in protocol.splitlines() if line.startswith("| S")}
    assert "✘ не выполнен" in rows["| S9"] and "✘ не выполнен" in rows["| S10"]
    assert "✔ пройден" in rows["| S1"]
    assert "- Квота после прогона: ещё не получена." in protocol


def test_a_finished_run_reads_as_finished(tmp_path):
    offline_run(tmp_path, ["S1"])
    protocol = read_protocol(tmp_path)
    assert "не завершён" not in protocol
    assert "- Итог: пройдено 1 из 1." in protocol


def test_an_interrupted_write_keeps_the_previous_file(tmp_path, monkeypatch):
    target = tmp_path / "protocol.md"
    run_scenarios.atomic_write(target, "старый".encode())

    def broken(src, dst):
        raise KeyboardInterrupt

    monkeypatch.setattr(run_scenarios.os, "replace", broken)
    with pytest.raises(KeyboardInterrupt):
        run_scenarios.atomic_write(target, "новый".encode())
    assert target.read_bytes() == "старый".encode()
    assert [path.name for path in tmp_path.iterdir()] == ["protocol.md"]


def test_a_write_that_fails_midway_leaves_no_temp_file(tmp_path):
    target = tmp_path / "s3-trace.json"
    run_scenarios.atomic_write(target, b"{}")
    with pytest.raises(TypeError):
        run_scenarios.atomic_write(target, "not bytes")  # type: ignore[arg-type]
    assert target.read_bytes() == b"{}"
    assert [path.name for path in tmp_path.iterdir()] == ["s3-trace.json"]


def test_an_interrupted_run_keeps_the_artifacts_it_did_not_reach(tmp_path, monkeypatch):
    (tmp_path / "s9-slides.pptx").write_bytes(b"committed deck")

    def interrupted(runner):
        raise KeyboardInterrupt

    monkeypatch.setattr(SCENARIOS["S9"], "run", interrupted)
    with pytest.raises(KeyboardInterrupt):
        offline_run(tmp_path, ["S1", "S9"])
    assert (tmp_path / "s9-slides.pptx").read_bytes() == b"committed deck"


def stub_real_run(monkeypatch):
    """A real-mode `main` with a test key and no network: the run itself is replaced."""
    seen = {}

    def settings(offline, db_path):
        return Settings(
            _env_file=None,
            db_path=db_path,
            stand_now="2026-12-02T08:00:00+09:00",
            llm_offline=offline,
            gigachat_api_key=None if offline else "test-key",
        )

    def fake_run(settings, inner, selected, out, **kw):
        seen["out"] = out
        return run_scenarios.Run(real=kw["real"], mode="m", started=datetime.now().astimezone())

    monkeypatch.setattr(run_scenarios, "settings_for", settings)
    monkeypatch.setattr(run_scenarios, "GatewayLLM", lambda settings: OfflineLLM())
    monkeypatch.setattr(run_scenarios, "run", fake_run)
    return seen


def test_only_a_full_real_run_writes_into_the_default_directory(tmp_path, monkeypatch):
    monkeypatch.setattr(run_scenarios, "DEFAULT_OUT", tmp_path / "protocol")
    seen = stub_real_run(monkeypatch)
    assert main([]) == 0
    assert seen["out"] == tmp_path / "protocol"
    for argv in (["--only", "S1"], ["--offline"]):
        assert main(argv) == 0
        try:
            assert seen["out"] != tmp_path / "protocol"
            assert seen["out"].parent == Path(tempfile.gettempdir())
        finally:
            if seen["out"].name.startswith("scenarios-"):
                shutil.rmtree(seen["out"], ignore_errors=True)


def test_a_refused_run_creates_no_output_directory(monkeypatch):
    def keyless(offline, db_path):
        return Settings(_env_file=None, db_path=db_path, gigachat_api_key=None)

    made = []
    plain_mkdtemp = tempfile.mkdtemp

    def mkdtemp(*args, **kwargs):
        if kwargs.get("prefix") == "scenarios-":
            made.append(kwargs)
        return plain_mkdtemp(*args, **kwargs)

    monkeypatch.setattr(run_scenarios, "settings_for", keyless)
    monkeypatch.setattr(tempfile, "mkdtemp", mkdtemp)
    assert main(["--only", "S1"]) == 2
    assert made == []


def stub_git(monkeypatch, root, status):
    """A repository at `root` whose `git status` prints `status(call_number)`; no real git."""
    calls = []

    def fake(args, **kwargs):
        if args[:2] == ["git", "rev-parse"]:
            return subprocess.CompletedProcess(args, 0, stdout="abc1234\n", stderr="")
        assert args[:2] == ["git", "status"]
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout=status(len(calls)), stderr="")

    monkeypatch.setattr(run_scenarios, "ROOT", root)
    monkeypatch.setattr(run_scenarios.subprocess, "run", fake)
    return calls


def commit_line(out):
    return next(line for line in read_protocol(out).splitlines() if line.startswith("- Коммит:"))


def test_the_runs_own_output_does_not_make_the_tree_dirty(tmp_path, monkeypatch):
    out = tmp_path / "docs" / "protocol"
    stub_git(
        monkeypatch, tmp_path, lambda n: " M docs/protocol/protocol.md\0 M docs/protocol/x.json\0"
    )
    offline_run(out, ["S1"])
    assert commit_line(out) == "- Коммит: abc1234."


def test_another_modified_file_is_marked(tmp_path, monkeypatch):
    out = tmp_path / "docs" / "protocol"
    stub_git(monkeypatch, tmp_path, lambda n: " M docs/protocol/protocol.md\0 M app/main.py\0")
    offline_run(out, ["S1"])
    assert commit_line(out) == "- Коммит: abc1234 (есть незакоммиченные изменения)."


def test_the_tree_is_read_once_before_the_first_scenario(tmp_path, monkeypatch):
    out = tmp_path / "docs" / "protocol"

    def status(n):
        # Anything that appears once the run has started must not change the commit line.
        return "" if not (out / "protocol.md").exists() else " M app/main.py\0"

    calls = stub_git(monkeypatch, tmp_path, status)
    offline_run(out, ["S1", "S4"])
    assert commit_line(out) == "- Коммит: abc1234."
    assert len(calls) == 1


def test_a_rename_into_the_output_directory_counts_as_a_change(tmp_path, monkeypatch):
    out = tmp_path / "docs" / "protocol"
    stub_git(monkeypatch, tmp_path, lambda n: "R  docs/protocol/notes.md\0app/notes.md\0")
    offline_run(out, ["S1"])
    assert commit_line(out) == "- Коммит: abc1234 (есть незакоммиченные изменения)."


def test_a_rename_inside_the_output_directory_does_not(tmp_path, monkeypatch):
    out = tmp_path / "docs" / "protocol"
    stub_git(monkeypatch, tmp_path, lambda n: "R  docs/protocol/b.md\0docs/protocol/a.md\0")
    offline_run(out, ["S1"])
    assert commit_line(out) == "- Коммит: abc1234."
