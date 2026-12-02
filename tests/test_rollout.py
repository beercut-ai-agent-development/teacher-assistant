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
# Tests run as an ordinary user: the app's uid and gid are this user's own.
AS_ME = "APP_UID=$(id -u); APP_GID=$(id -g); HOST=stand; "
STAMP = "[0-9]" * 8 + "T" + "[0-9]" * 6 + "Z"


def _stub_path(
    tmp_path: Path,
    srv: Path,
    up_results: list[int],
    *,
    build_result: int = 0,
    copy_result: int = 0,
    stop_result: int = 0,
    plant_on_stop: Path | None = None,
    ps: str = "cid-old",
    has_previous: bool = True,
) -> dict[str, str]:
    """A PATH whose ssh runs the payload locally and whose docker only records its calls."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log, ups = tmp_path / "docker.log", tmp_path / "ups"
    tagged, latest = tmp_path / "tagged", tmp_path / "latest-is-previous"
    ups.write_text(" ".join(str(code) for code in up_results))
    (tmp_path / "ps").write_text(ps)
    _tool(bin_dir, "ssh", SSH_STUB)
    _tool(bin_dir, "chown", f'echo "chown $*" >> "{log}"\n')
    previous = "echo sha256:older" if has_previous else "exit 1"
    plant = (
        f'rm -f "{srv}/data/app.db"; ln -s "{plant_on_stop}" "{srv}/data/app.db"'
        if plant_on_stop
        else ":"
    )
    _tool(
        bin_dir,
        "docker",
        f"""echo "$*" >> "{log}"
case "$*" in
  *" ps -a -q app") cat "{tmp_path / "ps"}" ;;
  "inspect --format {{{{.Image}}}} cid-old") echo sha256:old ;;
  "image inspect --format {{{{.Id}}}} teacher-assistant-app:previous")
    if [ -e "{tagged}" ]; then cat "{tagged}"; else {previous}; fi ;;
  "image inspect --format {{{{.Id}}}} teacher-assistant-app:latest")
    if [ -e "{latest}" ]; then cat "{tagged}"; else echo sha256:new; fi ;;
  "image tag teacher-assistant-app:previous teacher-assistant-app:latest") touch "{latest}" ;;
  "image tag "*" teacher-assistant-app:previous") echo "$3" > "{tagged}" ;;
  *" build app") exit {build_result} ;;
  "run --rm "*)
    if [ {copy_result} != 0 ]; then echo "docker: Error response from daemon: boom" >&2; exit 1; fi
    for out; do :; done
    out="{srv}/data${{out#/app/data}}"; mkdir "$out"; echo backup > "$out/app.db" ;;
  *" stop app") {plant}; exit {stop_result} ;;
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
    return _bash(AS_ME + 'remote release "$1" proxy-net', str(srv), env=env)


def _stand(tmp_path: Path, *, database: bool = True) -> Path:
    root = tmp_path / "srv"
    (root / "data").mkdir(parents=True)
    if database:
        (root / "data" / "app.db").write_text("migrated by the new image")
        (root / "data" / "app.db-wal").write_text("wal")
    return root


@pytest.fixture
def live(tmp_path):
    """A release directory whose database the stand's container has been writing."""
    return _stand(tmp_path)


def _first(calls: list[str], test) -> int:
    return next(i for i, call in enumerate(calls) if test(call))


def test_unhealthy_release_restores_the_previous_image_and_database(tmp_path, live):
    r = _release(tmp_path, live, up_results=[1, 0])
    assert r.returncode == 1
    assert "ROLLED BACK" in r.stderr and "restored from" in r.stderr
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
        _first(calls, lambda c: c == tags[0]),
        _first(calls, lambda c: c.endswith(" build app")),
        _first(calls, lambda c: c.startswith("run --rm --network none")),
        _first(calls, lambda c: " up " in c),
        _first(calls, lambda c: c.endswith(" stop app")),
        _first(calls, lambda c: c == tags[1]),
    ]
    assert order == sorted(order)
    copy = calls[order[2]]
    assert "sha256:old" in copy and f"-v {live}/data:/app/data" in copy
    assert (live / "data" / "app.db").read_text() == "backup\n"
    assert not (live / "data" / "app.db-wal").exists()
    # The failed new image is removed by its id, the superseded :previous is kept.
    assert [c for c in calls if c.startswith("rmi")] == ["rmi sha256:new"]


def test_failed_build_leaves_the_stand_alone(tmp_path, live):
    r = _release(tmp_path, live, up_results=[0], build_result=1)
    assert r.returncode == 1
    assert "the stand is unchanged" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if " up " in c or c.startswith(("run", "rmi"))]


def test_healthy_release_keeps_three_copies_and_removes_the_superseded_image(tmp_path, live):
    for stamp in ("20261101T000000Z", "20261102T000000Z", "20261103T000000Z"):
        (live / "data" / "backup" / stamp).mkdir(parents=True)
    r = _release(tmp_path, live, up_results=[0])
    assert r.returncode == 0, r.stderr
    calls = _docker_calls(tmp_path)
    assert "image tag teacher-assistant-app:previous teacher-assistant-app:latest" not in calls
    copies = sorted(p.name for p in (live / "data" / "backup").iterdir())
    assert len(copies) == 3 and "20261101T000000Z" not in copies
    assert (live / "data" / "backup" / copies[-1] / "app.db").read_text() == "backup\n"
    assert stat.S_IMODE((live / "data" / "backup").stat().st_mode) == 0o700
    assert [c for c in calls if c.startswith("rmi")] == ["rmi sha256:older"]
    assert any(
        c.startswith("compose -p teacher-assistant") and c.endswith(" build app") for c in calls
    )


def test_first_rollout_that_fails_its_health_check_has_nothing_to_restore(tmp_path):
    srv = _stand(tmp_path, database=False)
    r = _release(tmp_path, srv, up_results=[1], ps="", has_previous=False)
    assert r.returncode == 1
    assert "no database file yet" in r.stdout
    assert "first rollout" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.startswith(("image tag", "run", "rmi")) or "stop" in c]
    assert len([c for c in calls if " up " in c]) == 1


@pytest.mark.parametrize("state", ["stopped", "restarting"])
def test_a_stand_that_is_not_running_is_not_a_first_rollout(tmp_path, live, state):
    # `ps -a` lists the container in either state; the copy needs no running container.
    r = _release(tmp_path, live, up_results=[1, 0])
    assert r.returncode == 1
    assert "first rollout" not in r.stderr and "ROLLED BACK" in r.stderr
    calls = _docker_calls(tmp_path)
    assert any(c.endswith(" ps -a -q app") for c in calls)
    assert not [c for c in calls if c.startswith("exec")]
    assert any(c.startswith("run --rm --network none") for c in calls)


def test_without_a_database_file_the_rollout_goes_on(tmp_path):
    srv = _stand(tmp_path, database=False)
    r = _release(tmp_path, srv, up_results=[1, 0])
    assert r.returncode == 1
    assert "no database file yet: nothing to copy" in r.stdout
    assert "ROLLED BACK" in r.stderr and "the database was not touched" in r.stderr
    assert not [c for c in _docker_calls(tmp_path) if c.startswith("run")]


def test_a_failing_copy_shows_docker_and_stops_before_the_swap(tmp_path, live):
    r = _release(tmp_path, live, up_results=[0], copy_result=1)
    assert r.returncode == 1
    assert "Error response from daemon: boom" in r.stderr
    assert "nothing was swapped" in r.stderr
    assert not [c for c in _docker_calls(tmp_path) if " up " in c]


def test_two_containers_stop_the_rollout_before_anything_is_tagged(tmp_path, live):
    r = _release(tmp_path, live, up_results=[0], ps="cid-a\ncid-b\n")
    assert r.returncode == 1
    assert "found 2 app containers" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.startswith("image tag") or " build " in c or " up " in c]


def test_a_failed_rollback_says_so(tmp_path, live):
    r = _release(tmp_path, live, up_results=[1, 1])
    assert r.returncode == 1
    assert "ROLLBACK FAILED" in r.stderr and "ROLLED BACK" not in r.stderr


def test_a_refused_restore_is_a_failed_rollback_and_the_link_target_is_untouched(tmp_path, live):
    target = tmp_path / "outside.txt"
    target.write_text("not ours")
    r = _release(tmp_path, live, up_results=[1, 0], plant_on_stop=target)
    assert r.returncode == 1
    assert "ROLLBACK FAILED" in r.stderr and "could NOT be restored" in r.stderr
    assert target.read_text() == "not ours"
    assert (live / "data" / "app.db").is_symlink()


def test_a_container_that_cannot_be_stopped_is_a_failed_rollback(tmp_path, live):
    r = _release(tmp_path, live, up_results=[1, 0], stop_result=1)
    assert r.returncode == 1
    assert "ROLLBACK FAILED" in r.stderr and "could not be stopped" in r.stderr
    assert (live / "data" / "app.db").read_text() == "migrated by the new image"


def test_prune_removes_only_true_stamps_and_never_follows_names(tmp_path):
    srv = tmp_path / "srv"
    backups = srv / "data" / "backup"
    stamps = [f"202611{day:02d}T000000Z" for day in (1, 2, 3, 4, 6)]
    for stamp in stamps:
        (backups / stamp).mkdir(parents=True)
        (backups / stamp / "app.db").write_text(stamp)
    decoys = ["0 .ssh", "0 *", "keep", "zz manual"]
    for decoy in decoys:
        (backups / decoy).mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "file").write_text("outside")
    (backups / "20261105T000000Z").symlink_to(outside)
    # A working directory with a canary next to it, and a home with .ssh.
    work, canary, home = tmp_path / "work", tmp_path / "canary", tmp_path / "home"
    for path in (work, canary, home / ".ssh"):
        path.mkdir(parents=True)
    (work / ".ssh").mkdir()
    r = subprocess.run(
        [
            "bash",
            "-c",
            f'source "$1"; shift; {AS_ME} prune_backups "$1"',
            "t",
            str(SCRIPT),
            str(srv),
        ],
        capture_output=True,
        text=True,
        cwd=work,
        env={**os.environ, "HOME": str(home)},
        timeout=30,
    )
    assert r.returncode == 0, r.stderr
    left = sorted(p.name for p in backups.iterdir())
    assert left == sorted(
        [*decoys, "20261103T000000Z", "20261104T000000Z", "20261105T000000Z", "20261106T000000Z"]
    )
    assert (outside / "file").read_text() == "outside"
    assert canary.is_dir() and (home / ".ssh").is_dir() and (work / ".ssh").is_dir()
    assert "left alone in" in r.stdout and ": 5 entries" in r.stdout
    assert [line for line in r.stdout.splitlines() if line.startswith("+ rm")] == [
        "+ rm -rf -- ./20261101T000000Z",
        "+ rm -rf -- ./20261102T000000Z",
    ]


def _function(name: str, *args: str):
    return _bash(AS_ME + f'{name} "$@"', *args)


def test_restore_over_a_planted_link_is_refused(tmp_path):
    srv = _stand(tmp_path, database=False)
    copy = srv / "data" / "backup" / "20261101T000000Z"
    copy.mkdir(parents=True)
    (copy / "app.db").write_text("copy")
    target = tmp_path / "target"
    target.write_text("untouched")
    (srv / "data" / "app.db").symlink_to(target)
    r = _function("restore_database", str(srv), "20261101T000000Z")
    assert r.returncode == 1 and "refusing" in r.stderr
    assert target.read_text() == "untouched"
    assert (srv / "data" / "app.db").is_symlink()


def test_restore_from_a_linked_copy_is_refused(tmp_path):
    srv = _stand(tmp_path)
    copy = srv / "data" / "backup" / "20261101T000000Z"
    copy.mkdir(parents=True)
    secret = tmp_path / "secret"
    secret.write_text("secret")
    (copy / "app.db").symlink_to(secret)
    r = _function("restore_database", str(srv), "20261101T000000Z")
    assert r.returncode == 1
    assert (srv / "data" / "app.db").read_text() == "migrated by the new image"


def test_restore_writes_a_regular_file(tmp_path):
    srv = _stand(tmp_path)
    copy = srv / "data" / "backup" / "20261101T000000Z"
    copy.mkdir(parents=True)
    (copy / "app.db").write_text("copy")
    r = _function("restore_database", str(srv), "20261101T000000Z")
    assert r.returncode == 0, r.stderr
    db = srv / "data" / "app.db"
    assert db.read_text() == "copy" and not db.is_symlink()
    assert not (srv / "data" / "app.db-wal").exists()


def test_a_linked_database_is_never_copied(tmp_path):
    srv = _stand(tmp_path, database=False)
    target = tmp_path / "target"
    target.write_text("x")
    (srv / "data" / "app.db").symlink_to(target)
    r = _function("backup_database", str(srv), "20261101T000000Z", "sha256:img")
    assert r.returncode == 1 and "not a regular file" in r.stderr
    assert "+ docker" not in r.stdout


def _prepare(tmp_path: Path, srv: Path):
    env = _stub_path(tmp_path, srv, up_results=[0])
    return _bash(AS_ME + 'remote prepare_server "$1" proxy-net', str(srv), env=env)


def test_a_foreign_non_empty_directory_is_refused(tmp_path):
    srv = tmp_path / "srv"
    srv.mkdir()
    (srv / "index.php").write_text("someone else's site")
    r = _prepare(tmp_path, srv)
    assert r.returncode == 1
    assert "refusing" in r.stderr
    assert sorted(p.name for p in srv.iterdir()) == ["index.php"]


def test_the_directory_and_its_marker_come_first(tmp_path):
    srv = tmp_path / "srv"
    r = _prepare(tmp_path, srv)
    assert r.returncode == 0, r.stderr
    steps = [line for line in r.stdout.splitlines() if line.startswith("+ ")]
    # steps[0] is the ssh line, steps[1] the network check.
    assert steps[2:4] == [f"+ mkdir -p -- {srv}", f"+ touch -- {srv}/.teacher-assistant"]
    assert steps[4].startswith("+ mkdir -p -- ") and steps[5].startswith("+ chown -R -h -- ")
    assert (srv / ".teacher-assistant").exists() and (srv / "data").is_dir()
    (srv / "app" / "main.py").write_text("")
    again = _bash(
        AS_ME + 'remote prepare_server "$1" proxy-net',
        str(srv),
        env={**os.environ, "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}"},
    )
    assert again.returncode == 0
    assert "touch" not in again.stdout


def test_a_failed_settings_write_leaves_no_temporary_file(tmp_path, server):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    _tool(bin_dir, "mv", "exit 1\n")
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}
    r = _bash('create_settings "$1" ""', str(server), env=env)
    assert r.returncode == 1
    assert not (server / ".env").exists()
    assert not list(server.glob(".env*"))


def _lock_env(tmp_path: Path, flock: str) -> dict[str, str]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    _tool(bin_dir, "ssh", 'echo "$*" >> "' + str(tmp_path / "ssh.log") + '"\n' + SSH_STUB)
    _tool(bin_dir, "flock", flock)
    return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "TMPDIR": str(tmp_path)}


@pytest.mark.parametrize(("flock", "taken"), [(OK, True), ("exit 1\n", False)])
def test_the_rollout_lock(tmp_path, flock, taken):
    r = _bash(
        'HOST=stand; hold_lock "$1" && echo HELD', str(tmp_path), env=_lock_env(tmp_path, flock)
    )
    assert (r.returncode == 0 and "HELD" in r.stdout) is taken
    if not taken:
        assert "is held by another rollout" in r.stderr
    assert "ServerAliveInterval=15" in (tmp_path / "ssh.log").read_text()
    assert (tmp_path / ".rollout.lock").exists()
    assert not list(tmp_path.glob("rollout.*")), "the fifo directory is removed on exit"


def test_the_lock_is_given_back_after_a_signal(tmp_path):
    proc = subprocess.Popen(
        [
            "bash",
            "-c",
            'source "$1"; HOST=stand; hold_lock "$2" && echo HELD && sleep 30 & wait',
            "t",
            str(SCRIPT),
            str(tmp_path),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=_lock_env(tmp_path, OK),
    )
    assert (
        proc.stdout.readline().strip()
        == "+ ssh stand flock -n "
        + str(tmp_path / ".rollout.lock")
        + "   # held until this rollout ends"
    )
    proc.terminate()
    proc.wait(timeout=10)
    assert not list(tmp_path.glob("rollout.*"))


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


def test_prune_refuses_a_backup_directory_symlink(tmp_path):
    srv = tmp_path / "stand"
    (srv / "data").mkdir(parents=True)
    backup_target = tmp_path / "outside"
    backup_target.mkdir()
    (srv / "data" / "backup").symlink_to(backup_target, target_is_directory=True)
    result = _function("prune_backups", str(srv))
    assert result.returncode == 1
    assert "refusing to prune" in result.stderr
    assert backup_target.is_dir()


def test_prune_stays_inside_the_open_backup_directory_after_a_rename(tmp_path):
    srv = tmp_path / "stand"
    backup_dir = srv / "data" / "backup"
    for day in range(1, 5):
        (backup_dir / f"202611{day:02d}T000000Z").mkdir(parents=True)
    result = _bash(
        """
        run() {
            mv "$STAND/data/backup" "$STAND/data/moved"
            mkdir -p "$STAND/data/backup/20261101T000000Z"
            command "$@"
        }
        STAND=$1
        prune_backups "$STAND"
        """,
        str(srv),
    )
    assert result.returncode == 0, result.stderr
    assert (backup_dir / "20261101T000000Z").is_dir()
    assert not (srv / "data" / "moved" / "20261101T000000Z").exists()
