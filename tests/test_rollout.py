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


def _stub_path(tmp_path: Path, up_results: list[int], build_result: int = 0) -> dict[str, str]:
    """A PATH whose ssh runs the payload locally and whose docker only records its calls."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "docker.log"
    ups = tmp_path / "ups"
    ups.write_text(" ".join(str(code) for code in up_results))
    _tool(bin_dir, "ssh", 'shift; exec "$@"\n')
    _tool(
        bin_dir,
        "docker",
        f"""echo "$*" >> "{log}"
case "$*" in
  *" ps -q app") echo cid-old ;;
  "inspect --format {{{{.Image}}}} cid-old") echo sha256:old ;;
  *" build app") exit {build_result} ;;
  *" up "*)
    read -r first rest < "{ups}"; echo "$rest" > "{ups}"; exit "$first" ;;
esac
""",
    )
    return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}


def _docker_calls(tmp_path: Path) -> list[str]:
    return (tmp_path / "docker.log").read_text().splitlines()


def test_unhealthy_release_restores_the_previous_image(tmp_path):
    env = _stub_path(tmp_path, up_results=[1, 0])
    r = _bash("HOST=stand; remote release /opt/ta proxy-net", env=env)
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
    assert all("--wait" in c and "--no-build" in c for c in ups)
    # The previous image is tagged before the new one is built.
    assert calls.index(tags[0]) < next(i for i, c in enumerate(calls) if c.endswith(" build app"))


def test_failed_build_leaves_the_running_container_alone(tmp_path):
    env = _stub_path(tmp_path, up_results=[0], build_result=1)
    r = _bash("HOST=stand; remote release /opt/ta proxy-net", env=env)
    assert r.returncode == 1
    assert "running container is unchanged" in r.stderr
    assert not [c for c in _docker_calls(tmp_path) if " up " in c]


def test_healthy_release_succeeds_without_rollback(tmp_path):
    env = _stub_path(tmp_path, up_results=[0])
    r = _bash("HOST=stand; remote release /opt/ta proxy-net", env=env)
    assert r.returncode == 0, r.stderr
    assert "previous teacher-assistant-app:latest" not in "\n".join(_docker_calls(tmp_path))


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
    copied = [line for line in r.stdout.splitlines() if line.startswith("+ rsync")]
    assert copied and all(".env\\*" in line for line in copied)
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
    ],
)
def test_unsafe_arguments_are_refused(args):
    r = subprocess.run(
        [str(SCRIPT), "--dry-run", *args], capture_output=True, text=True, timeout=30
    )
    assert r.returncode != 0
    assert "+ " not in r.stdout
