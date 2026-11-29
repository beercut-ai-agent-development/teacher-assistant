"""deploy/rollout.sh, run against local stand-ins: no ssh, no Docker, no network."""

import os
import re
import stat
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "deploy" / "rollout.sh"
TEMPLATE = ROOT / "deploy" / "server.env.example"


def _bash(code: str, *args: str, env: dict[str, str] | None = None):
    return subprocess.run(
        # $0 differs from the sourced file, so the script defines its functions and stops.
        ["bash", "-c", f'source "$1"; shift; {code}', "rollout-test", str(SCRIPT), *args],
        capture_output=True,
        text=True,
        env=env,
        timeout=30,
    )


def _tool(bin_dir: Path, name: str, body: str) -> None:
    path = bin_dir / name
    path.write_text("#!/usr/bin/env bash\n" + body)
    path.chmod(0o755)


@pytest.fixture
def server(tmp_path):
    root = tmp_path / "srv"
    (root / "deploy").mkdir(parents=True)
    (root / "deploy" / "server.env.example").write_text(TEMPLATE.read_text())
    return root


def test_first_rollout_creates_private_settings_without_printing_the_code(server):
    r = _bash('create_settings "$1" "$2"', str(server), "https://stand.example.invalid")
    assert r.returncode == 0, r.stderr
    env_file = server / ".env"
    assert stat.S_IMODE(env_file.stat().st_mode) == 0o600
    values = dict(line.split("=", 1) for line in env_file.read_text().splitlines() if "=" in line)
    assert re.fullmatch(r"[0-9a-f]{12}", values["DEMO_ACCESS_CODE"])
    assert values["DEMO_ACCESS_CODE"] not in r.stdout + r.stderr
    assert values["PUBLIC_BASE_URL"] == "https://stand.example.invalid"
    assert values["GIGACHAT_API_KEY"] == ""
    assert values["LLM_FALLBACK_OFFLINE"] == "true"
    assert values["STAND_NOW"] == "2026-12-02T08:00:00+09:00"
    assert not list(server.glob(".env.*")), "no temporary file is left behind"


def test_existing_settings_are_never_overwritten_or_printed(server):
    env_file = server / ".env"
    env_file.write_text("GIGACHAT_API_KEY=kept-secret\n")
    r = _bash('create_settings "$1" "$2"', str(server), "https://other.example.invalid")
    assert r.returncode == 0
    assert env_file.read_text() == "GIGACHAT_API_KEY=kept-secret\n"
    assert "kept-secret" not in r.stdout + r.stderr


def test_two_first_rollouts_generate_different_codes(tmp_path):
    codes = set()
    for name in ("a", "b"):
        root = tmp_path / name
        (root / "deploy").mkdir(parents=True)
        (root / "deploy" / "server.env.example").write_text(TEMPLATE.read_text())
        assert _bash('create_settings "$1" ""', str(root)).returncode == 0
        codes.add(re.search(r"DEMO_ACCESS_CODE=(\w+)", (root / ".env").read_text()).group(1))
    assert len(codes) == 2


SSH_STUB = 'while [ "$1" = -o ]; do shift 2; done\nshift\nexec bash -c "$*"\n'
OK = "exit 0\n"


def _stub_path(
    tmp_path: Path,
    srv: Path,
    up_results: list[int],
    *,
    build_result: int = 0,
    ps: str = "cid-old",
    has_previous: bool = True,
) -> dict[str, str]:
    """A PATH whose ssh runs the payload locally and whose docker only records its calls."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log, ups, tagged = tmp_path / "docker.log", tmp_path / "ups", tmp_path / "tagged"
    ups.write_text(" ".join(str(code) for code in up_results))
    (tmp_path / "ps").write_text(ps)
    _tool(bin_dir, "ssh", SSH_STUB)
    _tool(bin_dir, "chown", f'echo "chown $*" >> "{log}"\n')
    previous = "echo sha256:older" if has_previous else "exit 1"
    _tool(
        bin_dir,
        "docker",
        f"""echo "$*" >> "{log}"
case "$*" in
  *" ps -q app") cat "{tmp_path / "ps"}" ;;
  "inspect --format {{{{.Image}}}} cid-old") echo sha256:old ;;
  "image inspect --format {{{{.Id}}}} teacher-assistant-app:previous")
    if [ -e "{tagged}" ]; then echo sha256:old; else {previous}; fi ;;
  "image inspect --format {{{{.Id}}}} teacher-assistant-app:latest") echo sha256:new ;;
  "image tag "*" teacher-assistant-app:previous") touch "{tagged}" ;;
  *" build app") exit {build_result} ;;
  "exec cid-old python "*)
    for out; do :; done
    out="{srv}/data${{out#/app/data}}"; mkdir -p "$out"; echo backup > "$out/app.db" ;;
  *" up "*)
    read -r first rest < "{ups}"; echo "$rest" > "{ups}"; exit "$first" ;;
esac
""",
    )
    return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}


def _docker_calls(tmp_path: Path) -> list[str]:
    return (tmp_path / "docker.log").read_text().splitlines()


def _release(tmp_path: Path, srv: Path, **stub):
    env = _stub_path(tmp_path, srv, **stub)
    return _bash('HOST=stand; remote release "$1" proxy-net', str(srv), env=env)


@pytest.fixture
def live(tmp_path):
    """A release directory whose database the running container has been writing."""
    root = tmp_path / "srv"
    (root / "data").mkdir(parents=True)
    (root / "data" / "app.db").write_text("migrated by the new image")
    (root / "data" / "app.db-wal").write_text("wal")
    return root


def test_unhealthy_release_restores_the_previous_image_and_database(tmp_path, live):
    r = _release(tmp_path, live, up_results=[1, 0])
    assert r.returncode == 1
    assert "ROLLED BACK" in r.stderr
    calls = _docker_calls(tmp_path)
    tags = [c for c in calls if c.startswith("image tag")]
    assert tags == [
        "image tag sha256:old teacher-assistant-app:previous",
        "image tag teacher-assistant-app:previous teacher-assistant-app:latest",
    ]
    ups = [c for c in calls if " up " in c]
    assert len(ups) == 2
    assert all("--wait" in c and "--no-build" in c and "-p teacher-assistant" in c for c in ups)
    order = [
        next(i for i, c in enumerate(calls) if key(c))
        for key in (
            lambda c: c == tags[0],
            lambda c: c.endswith(" build app"),
            lambda c: c.startswith("exec cid-old python"),
            lambda c: " up " in c,
            lambda c: c.endswith(" stop app"),
            lambda c: c == tags[1],
        )
    ]
    assert order == sorted(order)
    assert (live / "data" / "app.db").read_text() == "backup\n"
    assert not (live / "data" / "app.db-wal").exists()
    assert "chown 10001:10001 " + str(live / "data" / "app.db") in calls
    assert not [c for c in calls if c.startswith("rmi")]


def test_failed_build_leaves_the_running_container_alone(tmp_path, live):
    r = _release(tmp_path, live, up_results=[0], build_result=1)
    assert r.returncode == 1
    assert "running container is unchanged" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if " up " in c or c.startswith(("exec", "rmi"))]


def test_healthy_release_keeps_three_copies_and_removes_the_superseded_image(tmp_path, live):
    for stamp in ("20261101T000000Z", "20261102T000000Z", "20261103T000000Z"):
        (live / "data" / "backup" / stamp).mkdir(parents=True)
    r = _release(tmp_path, live, up_results=[0])
    assert r.returncode == 0, r.stderr
    calls = _docker_calls(tmp_path)
    assert "image tag teacher-assistant-app:previous teacher-assistant-app:latest" not in calls
    copies = sorted(p.name for p in (live / "data" / "backup").iterdir())
    assert len(copies) == 3 and "20261101T000000Z" not in copies
    assert (live / "data" / "backup" / copies[-1] / "app.db").exists()
    assert [c for c in calls if c.startswith("rmi")] == ["rmi sha256:older"]
    assert any(
        c.startswith("compose -p teacher-assistant") and c.endswith(" build app") for c in calls
    )


def test_first_rollout_that_fails_its_health_check_has_nothing_to_restore(tmp_path, live):
    r = _release(tmp_path, live, up_results=[1], ps="", has_previous=False)
    assert r.returncode == 1
    assert "first rollout" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.startswith(("image tag", "exec", "rmi")) or "stop" in c]
    assert len([c for c in calls if " up " in c]) == 1


def test_two_running_containers_stop_the_rollout_before_anything_is_tagged(tmp_path, live):
    r = _release(tmp_path, live, up_results=[0], ps="cid-a\ncid-b\n")
    assert r.returncode == 1
    assert "found 2 app containers" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.startswith("image tag") or " build " in c or " up " in c]


def test_a_failed_rollback_says_so(tmp_path, live):
    r = _release(tmp_path, live, up_results=[1, 1])
    assert r.returncode == 1
    assert "ROLLBACK FAILED" in r.stderr
    assert "ROLLED BACK" not in r.stderr


def _prepare(tmp_path: Path, srv: Path):
    env = _stub_path(tmp_path, srv, up_results=[0])
    return _bash('HOST=stand; remote prepare_server "$1" proxy-net', str(srv), env=env)


def test_a_foreign_non_empty_directory_is_refused(tmp_path):
    srv = tmp_path / "srv"
    srv.mkdir()
    (srv / "index.php").write_text("someone else's site")
    r = _prepare(tmp_path, srv)
    assert r.returncode == 1
    assert "refusing" in r.stderr
    assert sorted(p.name for p in srv.iterdir()) == ["index.php"]


def test_a_new_directory_gets_the_marker_and_a_marked_one_is_accepted(tmp_path):
    srv = tmp_path / "srv"
    r = _prepare(tmp_path, srv)
    assert r.returncode == 0, r.stderr
    assert (srv / ".teacher-assistant").exists() and (srv / "data").is_dir()
    assert "chown -R 10001:10001 " + str(srv / "data") in _docker_calls(tmp_path)
    (srv / "app" / "main.py").write_text("")
    assert (
        _bash(
            'HOST=stand; remote prepare_server "$1" proxy-net',
            str(srv),
            env={**os.environ, "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}"},
        ).returncode
        == 0
    )


def test_a_failed_settings_write_leaves_no_temporary_file(tmp_path, server):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    _tool(bin_dir, "mv", "exit 1\n")
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}
    r = _bash('create_settings "$1" ""', str(server), env=env)
    assert r.returncode == 1
    assert not (server / ".env").exists()
    assert not list(server.glob(".env*"))


@pytest.mark.parametrize(("flock", "taken"), [(OK, True), ("exit 1\n", False)])
def test_the_rollout_lock(tmp_path, flock, taken):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    _tool(bin_dir, "ssh", SSH_STUB)
    _tool(bin_dir, "flock", flock)
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "TMPDIR": str(tmp_path)}
    r = _bash('HOST=stand; hold_lock "$1" && echo HELD', str(tmp_path), env=env)
    assert (r.returncode == 0 and "HELD" in r.stdout) is taken
    if not taken:
        assert "another rollout is running" in r.stderr
    assert (tmp_path / ".rollout.lock").exists()
    assert not list(tmp_path.glob("rollout.*")), "the fifo directory is removed on exit"


def test_dry_run_touches_nothing(tmp_path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    marker = tmp_path / "called"
    for name in ("ssh", "rsync", "npm", "docker"):
        _tool(bin_dir, name, f'echo {name} >> "{marker}"; exit 1\n')
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}
    r = subprocess.run(
        [str(SCRIPT), "--dry-run", "--public-url", "https://stand.example.invalid", "root@h"],
        capture_output=True,
        text=True,
        env=env,
        timeout=30,
    )
    assert r.returncode == 0, r.stderr
    assert not marker.exists()
    assert "rsync" in r.stdout and "release /opt/teacher-assistant" in r.stdout
    assert "flock -n /opt/teacher-assistant/.rollout.lock" in r.stdout
    copied = [line for line in r.stdout.splitlines() if line.startswith("+ rsync")]
    assert copied and all(".env\\*" in line for line in copied)
    assert all("--no-owner --no-group" in line and "BatchMode=yes" in line for line in copied)
    for line in copied:
        assert not any(part in line for part in (".git", "tests", "node_modules", "data"))


@pytest.mark.parametrize(
    "args",
    [
        ["root@h;rm"],
        ["root@h", "/opt/a b"],
        ["root@h", "/opt/../etc"],
        ["root@h", "relative"],
        ["--public-url", "https://x$(id)", "root@h"],
        ["--public-url", "ftp://x", "root@h"],
        ["--public-url", "http://x", "root@h"],
    ],
)
def test_unsafe_arguments_are_refused(args):
    r = subprocess.run(
        [str(SCRIPT), "--dry-run", *args], capture_output=True, text=True, timeout=30
    )
    assert r.returncode != 0
    assert "+ " not in r.stdout
