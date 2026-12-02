"""deploy/rollout.sh, run against local stand-ins: no ssh, no Docker, no network."""

import os
import re
import shutil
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
    store: str = "classic",
    old_in_store: bool = True,
    pending: str | None = None,
    build_same: bool = False,
    fail_call: str | None = None,
    fail_message: str = "Error response from daemon: refused by the test",
) -> dict[str, str]:
    """A PATH whose ssh runs the payload locally and whose docker keeps a table of tags.

    The stand's container cid-old runs sha256:old; a build moves teacher-assistant-app:latest
    to sha256:new. STORE "classic" keeps every image it has seen; "containerd" keeps only
    images some tag points to, as Docker's containerd image store does. With OLD_IN_STORE
    false the container's image is already gone and :latest points elsewhere. PENDING is a
    :rollback-pending tag left by an earlier run; BUILD_SAME makes a build that leaves :latest
    where it was; FAIL_CALL is one exact argument string that fails with FAIL_MESSAGE.
    """
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log, ups = tmp_path / "docker.log", tmp_path / "ups"
    tags, known = tmp_path / "tags", tmp_path / "known"
    tags.mkdir()
    (tags / "teacher-assistant-app:latest").write_text(
        "sha256:old\n" if old_in_store else "sha256:stray\n"
    )
    if has_previous:
        (tags / "teacher-assistant-app:previous").write_text("sha256:older\n")
    known.write_text(("sha256:old\n" if old_in_store else "sha256:stray\n") + "sha256:older\n")
    if pending:
        (tags / "teacher-assistant-app:rollback-pending").write_text(pending + "\n")
        with known.open("a") as f:
            f.write(pending + "\n")
    fail = tmp_path / "fail-call"
    if fail_call:
        fail.write_text(fail_call)
        (tmp_path / "fail-message").write_text(fail_message + "\n")
    new_id = "sha256:old" if build_same else "sha256:new"
    ups.write_text(" ".join(str(code) for code in up_results))
    (tmp_path / "ps").write_text(ps)
    _tool(bin_dir, "ssh", SSH_STUB)
    _tool(bin_dir, "chown", f'echo "chown $*" >> "{log}"\n')
    plant = (
        f'rm -f "{srv}/data/app.db"; ln -s "{plant_on_stop}" "{srv}/data/app.db"'
        if plant_on_stop
        else ":"
    )
    _tool(
        bin_dir,
        "docker",
        f"""echo "$*" >> "{log}"
if [ -f "{fail}" ] && [ "$*" = "$(cat "{fail}")" ]; then
  cat "{tmp_path / "fail-message"}" >&2; exit 1
fi
T="{tags}" K="{known}"
exists() {{
  if [ {store} = classic ]; then grep -qx "$1" "$K"; return; fi
  for f in "$T"/*; do [ -f "$f" ] && [ "$(cat "$f")" = "$1" ] && return 0; done
  return 1
}}
resolve() {{
  case $1 in
    sha256:*) exists "$1" && echo "$1" && return 0 ;;
    *) [ -f "$T/$1" ] && cat "$T/$1" && return 0 ;;
  esac
  echo "Error response from daemon: No such image: $1" >&2
  return 1
}}
case "$*" in
  *" ps -a -q app") cat "{tmp_path / "ps"}" ;;
  "inspect --format {{{{.Image}}}} cid-old") echo sha256:old ;;
  "image inspect "*) for ref; do :; done; resolve "$ref" ;;
  "image tag "*) id=$(resolve "$3") || exit 1; echo "$id" > "$T/$4" ;;
  "image rm "* | "rmi "*)
    for ref; do :; done
    case $ref in
      sha256:*)
        resolve "$ref" >/dev/null || exit 1
        for f in "$T"/*; do [ -f "$f" ] && [ "$(cat "$f")" = "$ref" ] && rm -f "$f"; done
        grep -vx "$ref" "$K" > "$K.new"; mv "$K.new" "$K" ;;
      *)
        [ -f "$T/$ref" ] || {{ echo "No such image: $ref" >&2; exit 1; }}
        rm -f "$T/$ref" ;;
    esac ;;
  *" build app")
    [ {build_result} = 0 ] || exit {build_result}
    echo {new_id} > "$T/teacher-assistant-app:latest"; echo {new_id} >> "$K" ;;
  "run --rm "*)
    if [ {copy_result} != 0 ]; then echo "docker: Error response from daemon: boom" >&2; exit 1; fi
    for a; do case $a in sha256:*) img=$a ;; esac; done
    resolve "$img" >/dev/null || exit 125
    for out; do :; done
    out="{srv}/data${{out#/app/data}}"; mkdir "$out"; echo backup > "$out/app.db" ;;
  *" stop app") {plant}; exit {stop_result} ;;
  *" up "*)
    read -r first rest < "{ups}"; echo "$rest" > "{ups}"
    [ "$first" = 0 ] || exit "$first"
    resolve teacher-assistant-app:latest > "{tmp_path / "serving"}" || exit 1 ;;
esac
""",
    )
    return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}


def _tag(tmp_path: Path, name: str) -> str | None:
    path = tmp_path / "tags" / f"teacher-assistant-app:{name}"
    return path.read_text().strip() if path.exists() else None


def _serving(tmp_path: Path) -> str | None:
    path = tmp_path / "serving"
    return path.read_text().strip() if path.exists() else None


def _docker_calls(tmp_path: Path) -> list[str]:
    log = tmp_path / "docker.log"
    return log.read_text().splitlines() if log.exists() else []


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


@pytest.mark.parametrize("store", ["classic", "containerd"])
def test_unhealthy_release_restores_the_previous_image_and_database(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[1, 0], store=store)
    assert r.returncode == 1
    assert "ROLLED BACK" in r.stderr and "restored from" in r.stderr
    calls = _docker_calls(tmp_path)
    tags = [c for c in calls if c.startswith("image tag")]
    assert tags == [
        "image tag sha256:old teacher-assistant-app:rollback-pending",
        "image tag teacher-assistant-app:rollback-pending teacher-assistant-app:previous",
        "image tag teacher-assistant-app:previous teacher-assistant-app:latest",
    ]
    ups = [c for c in calls if " up " in c]
    assert len(ups) == 2
    assert all("--wait" in c and "--no-build" in c and "-p teacher-assistant" in c for c in ups)
    order = [
        _first(calls, lambda c: c == tags[0]),
        _first(calls, lambda c: c.endswith(" build app")),
        _first(calls, lambda c: c == tags[1]),
        _first(calls, lambda c: c == "image rm teacher-assistant-app:rollback-pending"),
        _first(calls, lambda c: c.startswith("run --rm --network none")),
        _first(calls, lambda c: " up " in c),
        _first(calls, lambda c: c.endswith(" stop app")),
        _first(calls, lambda c: c == tags[2]),
    ]
    assert order == sorted(order)
    copy = calls[order[4]]
    assert "sha256:old" in copy and f"-v {live}/data:/app/data" in copy
    for flag in (
        "--network none",
        "--memory 256m",
        "--pids-limit 64",
        "--cap-drop ALL",
        "--security-opt no-new-privileges",
    ):
        assert flag in copy
    assert (live / "data" / "app.db").read_text() == "backup\n"
    assert not (live / "data" / "app.db-wal").exists()
    # The failed new image is removed by its id, the superseded :previous is kept.
    # On the containerd store the failed image left with its last tag: nothing to remove.
    expected = ["rmi sha256:new"] if store == "classic" else []
    assert [c for c in calls if c.startswith("rmi")] == expected
    assert _tag(tmp_path, "previous") == _tag(tmp_path, "latest") == "sha256:old"


def test_failed_build_leaves_the_stand_alone(tmp_path, live):
    r = _release(tmp_path, live, up_results=[0], build_result=1)
    assert r.returncode == 1
    assert "the stand is unchanged" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if " up " in c or c.startswith(("run", "rmi", "image rm"))]
    # Only the holding tag, before the build; :previous is not touched.
    assert [c for c in calls if c.startswith("image tag")] == [
        "image tag sha256:old teacher-assistant-app:rollback-pending"
    ]
    assert _tag(tmp_path, "previous") == "sha256:older"


@pytest.mark.parametrize("store", ["classic", "containerd"])
def test_healthy_release_keeps_three_copies_and_removes_the_superseded_image(tmp_path, live, store):
    for stamp in ("20261101T000000Z", "20261102T000000Z", "20261103T000000Z"):
        (live / "data" / "backup" / stamp).mkdir(parents=True)
    r = _release(tmp_path, live, up_results=[0], store=store)
    assert r.returncode == 0, r.stderr
    calls = _docker_calls(tmp_path)
    assert "image tag teacher-assistant-app:previous teacher-assistant-app:latest" not in calls
    copies = sorted(p.name for p in (live / "data" / "backup").iterdir())
    assert len(copies) == 3 and "20261101T000000Z" not in copies
    assert (live / "data" / "backup" / copies[-1] / "app.db").read_text() == "backup\n"
    assert stat.S_IMODE((live / "data" / "backup").stat().st_mode) == 0o700
    # On the containerd store the superseded image left when :previous moved off it.
    expected = ["rmi sha256:older"] if store == "classic" else []
    assert [c for c in calls if c.startswith("rmi")] == expected
    assert _tag(tmp_path, "previous") == "sha256:old"
    assert any(
        c.startswith("compose -p teacher-assistant") and c.endswith(" build app") for c in calls
    )


def test_first_rollout_that_fails_its_health_check_has_nothing_to_restore(tmp_path):
    srv = _stand(tmp_path, database=False)
    r = _release(tmp_path, srv, up_results=[1], ps="", has_previous=False)
    assert r.returncode == 1
    assert "no database file yet" in r.stdout
    assert "first rollout" in r.stderr
    assert "the new container was stopped" in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.startswith(("image tag", "run", "rmi"))]
    assert len([c for c in calls if " up " in c]) == 1
    stops = [c for c in calls if "stop" in c]
    assert len(stops) == 1 and stops[0].endswith(" stop app")
    assert _first(calls, lambda c: " up " in c) < _first(calls, lambda c: c.endswith(" stop app"))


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


def _function(name: str, *args: str, env: dict[str, str] | None = None):
    return _bash(AS_ME + f'{name} "$@"', *args, env=env)


def _no_docker(tmp_path: Path) -> dict[str, str]:
    """A PATH on which docker and ssh only fail: a test never reaches the real ones."""
    bin_dir = tmp_path / "nodocker"
    bin_dir.mkdir()
    for name in ("docker", "ssh"):
        _tool(bin_dir, name, f'echo "{name} $*" >> "{tmp_path / "docker.log"}"; exit 1\n')
    return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}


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
    r = _function(
        "backup_database", str(srv), "20261101T000000Z", "sha256:img", env=_no_docker(tmp_path)
    )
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


# ---- The safety review's hostile cases: the container's uid controls every name under data/ ----


def test_a_backup_directory_swapped_for_a_link_is_never_chmodded(tmp_path, live):
    # R1: the container replaces data/backup with a link in the moment after the checks.
    canary = tmp_path / "canary"
    canary.mkdir()
    canary.chmod(0o755)
    before = canary.stat()
    env = _stub_path(tmp_path, live, up_results=[0])
    r = _bash(
        AS_ME
        + """
        run() {
            [ -e "$STAND/data/backup" ] || [ -L "$STAND/data/backup" ] ||
                ln -s "$CANARY" "$STAND/data/backup"
            printf '+'; printf ' %q' "$@"; printf '\\n'
            "$@"
        }
        STAND=$1 CANARY=$2
        backup_database "$STAND" 20261101T000000Z sha256:img
        """,
        str(live),
        str(canary),
        env=env,
    )
    after = canary.stat()
    assert stat.S_IMODE(after.st_mode) == stat.S_IMODE(before.st_mode) == 0o755
    assert r.returncode == 1
    assert (after.st_uid, after.st_gid) == (before.st_uid, before.st_gid)
    assert not [c for c in _docker_calls(tmp_path) if c.startswith("run")]


def test_planted_future_stamps_never_cost_the_new_copy(tmp_path, live):
    # R2: stamps sort by name; future-dated ones made the new copy the «oldest».
    for year in (2997, 2998, 2999):
        planted = live / "data" / "backup" / f"{year}0101T000000Z"
        planted.mkdir(parents=True)
        (planted / "app.db").write_text("planted")
    r = _release(tmp_path, live, up_results=[1, 0])
    assert r.returncode == 1
    assert "ROLLED BACK" in r.stderr and "restored from" in r.stderr, r.stderr
    assert (live / "data" / "app.db").read_text() == "backup\n"
    copies = sorted(p.name for p in (live / "data" / "backup").iterdir())
    assert len(copies) == 3 and copies[1:] == ["29980101T000000Z", "29990101T000000Z"]
    assert (live / "data" / "backup" / copies[0] / "app.db").read_text() == "backup\n"


def test_a_copy_gone_after_the_prune_stops_the_release_before_the_swap(tmp_path, live):
    env = _stub_path(tmp_path, live, up_results=[0])
    r = _bash(
        AS_ME
        + """
        prune_backups() { rm -rf -- "$1"/data/backup/*; }
        remote release "$1" proxy-net
        """,
        str(live),
        env=env,
    )
    assert r.returncode == 1
    assert "nothing was swapped" in r.stderr
    assert not [c for c in _docker_calls(tmp_path) if " up " in c]


def test_a_restore_that_cannot_clear_the_wal_keeps_the_live_database(tmp_path):
    # R3: a directory named app.db-wal made the restore fail after app.db was removed.
    srv = _stand(tmp_path)
    (srv / "data" / "app.db-wal").unlink()
    (srv / "data" / "app.db-wal").mkdir()
    copy = srv / "data" / "backup" / "20261101T000000Z"
    copy.mkdir(parents=True)
    (copy / "app.db").write_text("copy")
    r = _function("restore_database", str(srv), "20261101T000000Z")
    assert r.returncode != 0
    assert (srv / "data" / "app.db").read_text() == "migrated by the new image"


# ---- The stand's directory is checked, read-only, before anything is built ----


def _main_env(tmp_path: Path, git_status: str = "") -> dict[str, str]:
    """ssh runs the payload here; npm, rsync and git only record (git: a fixed state)."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "calls.log"
    _tool(bin_dir, "ssh", f'echo "ssh $*" >> "{log}"\n' + SSH_STUB)
    for name in ("npm", "rsync", "docker"):
        _tool(bin_dir, name, f'echo "{name} $*" >> "{log}"; exit 1\n')
    (tmp_path / "git-status").write_text(git_status)
    _tool(
        bin_dir,
        "git",
        f"""case "$1" in
  rev-parse) echo 0123456789abcdef0123456789abcdef01234567 ;;
  status) cat "{tmp_path / "git-status"}" ;;
  *) exit 1 ;;
esac
""",
    )
    return {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}


def _main(env: dict[str, str], *args: str):
    return subprocess.run([str(SCRIPT), *args], capture_output=True, text=True, env=env, timeout=30)


def _calls(tmp_path: Path) -> list[str]:
    log = tmp_path / "calls.log"
    return log.read_text().splitlines() if log.exists() else []


def test_an_unmarked_stand_is_refused_before_the_build_with_the_command_to_run(tmp_path):
    srv = tmp_path / "srv"
    (srv / "data").mkdir(parents=True)
    (srv / "data" / "app.db").write_text("live")
    r = _main(_main_env(tmp_path), "root@stand", str(srv))
    assert r.returncode != 0
    assert f"ssh root@stand touch {srv}/.teacher-assistant" in r.stderr
    calls = _calls(tmp_path)
    assert calls and all(c.startswith("ssh ") for c in calls), "no npm, rsync or docker"
    assert sorted(p.name for p in srv.iterdir()) == ["data"]


def test_a_directory_as_the_marker_is_refused(tmp_path):
    srv = tmp_path / "srv"
    (srv / ".teacher-assistant").mkdir(parents=True)
    (srv / "index.php").write_text("someone else's site")
    r = _prepare(tmp_path, srv)
    assert r.returncode == 1 and "refusing" in r.stderr
    assert "touch" not in r.stdout
    assert sorted(p.name for p in srv.iterdir()) == [".teacher-assistant", "index.php"]
    assert not [c for c in _docker_calls(tmp_path) if not c.startswith("network inspect")]


@pytest.mark.parametrize("kind", ["symlink", "file"])
def test_prepare_refuses_a_dir_that_is_not_a_real_directory(tmp_path, kind):
    real = tmp_path / "real"
    real.mkdir()
    (real / ".teacher-assistant").write_text("")
    srv = tmp_path / "srv"
    if kind == "symlink":
        srv.symlink_to(real, target_is_directory=True)
    else:
        srv.write_text("a file")
    r = _prepare(tmp_path, srv)
    assert r.returncode == 1 and "not a directory" in r.stderr
    assert sorted(p.name for p in real.iterdir()) == [".teacher-assistant"]
    assert "+ mkdir" not in r.stdout and "+ chown" not in r.stdout


# ---- What is rolled out: the commit, and never an uncommitted tree by accident ----


def test_a_dirty_tree_is_refused_without_allow_dirty(tmp_path):
    srv = tmp_path / "srv"
    r = _main(_main_env(tmp_path, " M app/main.py\n"), "root@stand", str(srv))
    assert r.returncode != 0
    assert "app/main.py" in r.stdout + r.stderr and "--allow-dirty" in r.stderr
    assert not _calls(tmp_path), "refused before anything is contacted"


def test_allow_dirty_rolls_the_tree_out_and_names_the_commit(tmp_path):
    srv = tmp_path / "srv"
    r = _main(_main_env(tmp_path, " M app/main.py\n"), "--allow-dirty", "root@stand", str(srv))
    # The stub npm fails the build: far enough to see the check passed.
    assert "rolling out commit 0123456789abcdef0123456789abcdef01234567" in r.stdout
    assert any(c.startswith("npm ") for c in _calls(tmp_path))
    assert not srv.exists(), "the read-only check creates nothing"


def test_dry_run_works_on_a_dirty_tree(tmp_path):
    r = _main(_main_env(tmp_path, " M deploy/rollout.sh\n"), "--dry-run", "root@example.invalid")
    assert r.returncode == 0, r.stderr
    assert "deploy/rollout.sh" in r.stdout and "rolling out commit" in r.stdout
    assert not _calls(tmp_path)


# ---- More hostile names under data/ (written by the container's uid) ----


def test_prune_leaves_dash_and_newline_names_alone(tmp_path):
    srv = tmp_path / "srv"
    backups = srv / "data" / "backup"
    for day in range(1, 6):
        (backups / f"202611{day:02d}T000000Z").mkdir(parents=True)
    hostile = ["-rf", "-rf --no-preserve-root", "20261101T000000Z\n", "a\nb", "\n20261101T000000Z"]
    for name in hostile:
        (backups / name).mkdir()
    canary = tmp_path / "canary"
    canary.mkdir()
    r = _function("prune_backups", str(srv))
    assert r.returncode == 0, r.stderr
    left = {p.name for p in backups.iterdir()}
    assert set(hostile) <= left
    assert left - set(hostile) == {f"202611{day:02d}T000000Z" for day in (3, 4, 5)}
    assert [line for line in r.stdout.splitlines() if line.startswith("+ ")] == [
        "+ rm -rf -- ./20261101T000000Z",
        "+ rm -rf -- ./20261102T000000Z",
    ]
    assert canary.is_dir()


def _linked_data(tmp_path: Path) -> tuple[Path, Path]:
    srv, outside = tmp_path / "srv", tmp_path / "outside"
    srv.mkdir()
    (outside / "backup").mkdir(parents=True)
    for day in range(1, 6):
        (outside / "backup" / f"202611{day:02d}T000000Z").mkdir()
        (outside / "backup" / f"202611{day:02d}T000000Z" / "app.db").write_text("x")
    (outside / "app.db").write_text("outside")
    (srv / "data").symlink_to(outside, target_is_directory=True)
    return srv, outside


def _tree(path: Path) -> list[tuple[str, int]]:
    return sorted(
        (str(p.relative_to(path)), stat.S_IMODE(p.lstat().st_mode)) for p in path.rglob("*")
    )


@pytest.mark.parametrize("step", ["prepare", "prune", "backup", "backup-fresh", "restore"])
def test_data_as_a_link_is_refused_everywhere(tmp_path, step):
    srv, outside = _linked_data(tmp_path)
    if step == "backup-fresh":
        shutil.rmtree(outside / "backup")
    before = _tree(outside)
    if step == "prepare":
        (srv / ".teacher-assistant").write_text("")
        r = _prepare(tmp_path, srv)
    elif step == "prune":
        r = _function("prune_backups", str(srv), env=_no_docker(tmp_path))
    elif step.startswith("backup"):
        r = _function(
            "backup_database", str(srv), "20261201T000000Z", "sha256:img", env=_no_docker(tmp_path)
        )
    else:
        r = _function("restore_database", str(srv), "20261101T000000Z", env=_no_docker(tmp_path))
    assert r.returncode == 1 and "refusing" in r.stderr
    assert _tree(outside) == before
    assert not [
        line
        for line in r.stdout.splitlines()
        if line.startswith("+ ") and "ssh" not in line[:6] and "network inspect" not in line
    ]


@pytest.mark.parametrize("step", ["backup", "restore"])
def test_a_linked_backup_directory_is_refused(tmp_path, step):
    srv = _stand(tmp_path)
    outside = tmp_path / "outside"
    (outside / "20261101T000000Z").mkdir(parents=True)
    (outside / "20261101T000000Z" / "app.db").write_text("planted")
    outside.chmod(0o755)
    (srv / "data" / "backup").symlink_to(outside, target_is_directory=True)
    before = _tree(outside)
    if step == "backup":
        r = _function(
            "backup_database", str(srv), "20261201T000000Z", "sha256:img", env=_no_docker(tmp_path)
        )
    else:
        r = _function("restore_database", str(srv), "20261101T000000Z", env=_no_docker(tmp_path))
    assert r.returncode == 1 and "refusing" in r.stderr
    assert _tree(outside) == before and stat.S_IMODE(outside.stat().st_mode) == 0o755
    assert (srv / "data" / "app.db").read_text() == "migrated by the new image"
    assert "+ " not in r.stdout


def test_a_stamp_directory_the_container_made_a_link_is_not_taken_as_the_copy(tmp_path, live):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "app.db").write_text("planted")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    # The copy container makes backup/STAMP a link to a directory with an app.db.
    _tool(
        bin_dir,
        "docker",
        f'for out; do :; done\nln -s "{outside}" "{live}/data${{out#/app/data}}"\n',
    )
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}
    r = _bash(AS_ME + 'backup_database "$1" 20261201T000000Z sha256:img', str(live), env=env)
    assert r.returncode == 1 and "database copy missing" in r.stderr
    assert (outside / "app.db").read_text() == "planted"


def test_a_restore_from_a_linked_stamp_directory_is_refused(tmp_path):
    srv = _stand(tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "app.db").write_text("planted")
    (srv / "data" / "backup").mkdir()
    (srv / "data" / "backup" / "20261101T000000Z").symlink_to(outside, target_is_directory=True)
    r = _function("restore_database", str(srv), "20261101T000000Z")
    assert r.returncode == 1 and "refusing" in r.stderr
    assert (srv / "data" / "app.db").read_text() == "migrated by the new image"
    assert (srv / "data" / "app.db-wal").read_text() == "wal"


def test_the_settings_file_is_never_read(tmp_path, live):
    # Mode 000: any read of .env by the script (run as an ordinary user here) fails.
    (live / ".teacher-assistant").write_text("")
    (live / "deploy").mkdir()
    (live / "deploy" / "server.env.example").write_text(TEMPLATE.read_text())
    env_file = live / ".env"
    env_file.write_text("DEMO_ACCESS_CODE=never-shown\n")
    env_file.chmod(0o000)
    try:
        env = _stub_path(tmp_path, live, up_results=[0])
        r = _bash(
            AS_ME
            + """
            remote check_target "$1" && remote prepare_server "$1" proxy-net &&
                remote create_settings "$1" "" && remote release "$1" proxy-net
            """,
            str(live),
            env=env,
        )
        assert r.returncode == 0, r.stderr
        assert "settings file exists, left unchanged" in r.stdout
        assert "never-shown" not in r.stdout + r.stderr
        assert stat.S_IMODE(env_file.lstat().st_mode) == 0
    finally:
        env_file.chmod(0o600)
    assert env_file.read_text() == "DEMO_ACCESS_CODE=never-shown\n"


def test_the_copied_top_level_files_count_as_uncommitted_changes(tmp_path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "calls.log"
    _tool(bin_dir, "ssh", f'echo "ssh $*" >> "{log}"; exit 1\n')
    _tool(
        bin_dir,
        "git",
        f"""echo "git $*" >> "{tmp_path / "git.log"}"
case "$1" in
  rev-parse) echo 0123456789abcdef0123456789abcdef01234567 ;;
  status) case " $* " in *" uv.lock "*) echo " M uv.lock" ;; esac ;;
  *) exit 1 ;;
esac
""",
    )
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}
    r = _main(env, "root@stand", str(tmp_path / "srv"))
    assert r.returncode != 0 and "uv.lock" in r.stdout and "--allow-dirty" in r.stderr
    status = [c for c in (tmp_path / "git.log").read_text().splitlines() if " status " in c]
    assert status == [
        "git status --porcelain -- app web deploy pyproject.toml uv.lock .python-version"
    ]
    assert not _calls(tmp_path)


# A `cd` that leaves the process in DECOY while $PWD reads as the real data/backup: the
# guards must ask the kernel (pwd -P), not trust the string bash computed.
_LYING_CD = """
cd() {
    builtin cd "$@" || return
    case "$*" in
        *data/backup) builtin cd -P -- "$DECOY" && PWD=$STAND/data/backup ;;
    esac
}
"""


def test_prune_asks_the_kernel_where_it_is(tmp_path):
    srv, decoy = tmp_path / "srv", tmp_path / "decoy"
    (srv / "data" / "backup").mkdir(parents=True)
    for day in range(1, 6):
        (decoy / f"202611{day:02d}T000000Z").mkdir(parents=True)
    r = _bash(
        AS_ME + _LYING_CD + 'STAND=$1 DECOY=$2; prune_backups "$STAND"',
        str(srv.resolve()),
        str(decoy.resolve()),
        env=_no_docker(tmp_path),
    )
    assert r.returncode == 1 and "refusing to prune" in r.stderr
    assert len(list(decoy.iterdir())) == 5
    assert "+ rm" not in r.stdout


def test_backup_closes_only_the_directory_the_kernel_is_in(tmp_path, live):
    (live / "data" / "backup").mkdir()
    decoy = tmp_path / "decoy"
    decoy.mkdir()
    decoy.chmod(0o755)
    r = _bash(
        AS_ME
        + _LYING_CD
        + 'STAND=$1 DECOY=$2; backup_database "$STAND" 20261201T000000Z sha256:img',
        str(live.resolve()),
        str(decoy.resolve()),
        env=_no_docker(tmp_path),
    )
    assert r.returncode == 1 and "refusing" in r.stderr
    assert stat.S_IMODE(decoy.stat().st_mode) == 0o755
    assert "+ chmod" not in r.stdout
    assert not _docker_calls(tmp_path)


# ---- The image store: Docker's containerd store deletes an image that lost its last tag ----

STORES = ["classic", "containerd"]


@pytest.mark.parametrize("store", STORES)
def test_a_healthy_rollout_keeps_the_stands_image_as_previous(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[0], store=store)
    assert r.returncode == 0, r.stderr
    assert "No such image" not in r.stdout + r.stderr
    assert _tag(tmp_path, "previous") == "sha256:old"
    assert _tag(tmp_path, "latest") == _serving(tmp_path) == "sha256:new"
    assert _tag(tmp_path, "rollback-pending") is None
    calls = _docker_calls(tmp_path)
    hold = _first(
        calls, lambda c: c == "image tag sha256:old teacher-assistant-app:rollback-pending"
    )
    assert hold < _first(calls, lambda c: c.endswith(" build app"))


@pytest.mark.parametrize("store", STORES)
def test_an_unhealthy_rollout_goes_back_to_the_stands_image(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[1, 0], store=store)
    assert r.returncode == 1
    assert "No such image" not in r.stdout + r.stderr
    assert r.stderr.splitlines()[-1].startswith("ROLLED BACK"), r.stderr
    assert _tag(tmp_path, "latest") == _tag(tmp_path, "previous") == "sha256:old"
    assert _serving(tmp_path) == "sha256:old"
    assert (live / "data" / "app.db").read_text() == "backup\n"


@pytest.mark.parametrize("store", STORES)
def test_a_failed_build_leaves_the_former_previous_in_place(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[0], build_result=1, store=store)
    assert r.returncode == 1 and "the stand is unchanged" in r.stderr
    assert _tag(tmp_path, "previous") == "sha256:older"
    assert _tag(tmp_path, "latest") == "sha256:old"
    assert _serving(tmp_path) is None


def _release_merged(tmp_path: Path, srv: Path, **stub):
    """The release with stderr merged into stdout, to see what is said before what."""
    env = _stub_path(tmp_path, srv, **stub)
    return _bash(AS_ME + 'remote release "$1" proxy-net 2>&1', str(srv), env=env)


MISSING = "no longer in the image store"


@pytest.mark.parametrize("store", STORES)
def test_a_stand_image_gone_from_the_store_is_said_and_the_rollout_goes_on(tmp_path, live, store):
    r = _release_merged(tmp_path, live, up_results=[0], store=store, old_in_store=False)
    assert r.returncode == 0, r.stdout
    out = r.stdout
    assert out.count(MISSING) == 1 and "no previous image to go back to" in out
    assert out.index(MISSING) < out.index(" build app")
    calls = _docker_calls(tmp_path)
    copy = calls[_first(calls, lambda c: c.startswith("run --rm"))]
    assert "sha256:new" in copy and "sha256:old" not in copy
    assert not [c for c in calls if c.startswith("image tag")]
    assert _tag(tmp_path, "previous") == "sha256:older"
    assert _serving(tmp_path) == "sha256:new"


@pytest.mark.parametrize("store", STORES)
def test_without_the_stand_image_an_unhealthy_rollout_is_a_truthful_failure(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[1, 0], store=store, old_in_store=False)
    assert r.returncode == 1
    last = r.stderr.splitlines()[-1]
    assert last.startswith("ROLLBACK FAILED:") and "no previous image" in last, r.stderr
    assert "restored from" in last
    assert (live / "data" / "app.db").read_text() == "backup\n"
    calls = _docker_calls(tmp_path)
    assert len([c for c in calls if " up " in c]) == 1, "no previous image is started"
    assert len([c for c in calls if c.endswith(" stop app")]) == 1
    assert not [c for c in calls if c.startswith(("image tag", "rmi"))]


# ---- Review round 2: paths the first round tested only in scratch ----

HOLD = "image tag sha256:old teacher-assistant-app:rollback-pending"
PROMOTE = "image tag teacher-assistant-app:rollback-pending teacher-assistant-app:previous"


@pytest.mark.parametrize("store", STORES)
def test_a_docker_that_does_not_answer_is_not_a_lost_image(tmp_path, live, store):
    # m3: only "No such image" means the image left the store.
    r = _release(
        tmp_path,
        live,
        up_results=[0],
        store=store,
        fail_call="image inspect --format {{.Id}} sha256:old",
        fail_message="Cannot connect to the Docker daemon at unix:///var/run/docker.sock",
    )
    assert r.returncode == 1
    assert "Cannot connect to the Docker daemon" in r.stderr
    assert r.stderr.splitlines()[-1] == (
        "could not ask Docker about the stand's image: nothing was changed"
    )
    assert MISSING not in r.stderr
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.endswith(" build app") or c.startswith("image tag")]


@pytest.mark.parametrize("store", STORES)
def test_a_holding_tag_that_cannot_be_set_changes_nothing(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[0], store=store, fail_call=HOLD)
    assert r.returncode == 1
    assert r.stderr.splitlines()[-1] == (
        "could not hold the stand's image with a tag: nothing was changed"
    )
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.endswith(" build app") or " up " in c]
    assert _tag(tmp_path, "latest") == "sha256:old"
    assert _tag(tmp_path, "previous") == "sha256:older"
    assert _tag(tmp_path, "rollback-pending") is None


@pytest.mark.parametrize("store", STORES)
def test_a_failed_promotion_swaps_nothing(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[0], store=store, fail_call=PROMOTE)
    assert r.returncode == 1
    assert r.stderr.splitlines()[-1] == (
        "could not tag the stand's image :previous: nothing was swapped"
    )
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if " up " in c or c.endswith(" stop app")]
    assert not [c for c in calls if c.startswith(("run --rm", "rmi"))]
    assert _tag(tmp_path, "previous") == "sha256:older"
    assert _tag(tmp_path, "rollback-pending") == "sha256:old", "the stand's image stays held"
    assert (live / "data" / "app.db").read_text() == "migrated by the new image"


@pytest.mark.parametrize("store", STORES)
@pytest.mark.parametrize("left", ["sha256:old", "sha256:stale"])
def test_a_leftover_holding_tag_is_taken_over(tmp_path, live, store, left):
    r = _release(tmp_path, live, up_results=[0], store=store, pending=left)
    assert r.returncode == 0, r.stderr
    assert _tag(tmp_path, "previous") == "sha256:old"
    assert _tag(tmp_path, "rollback-pending") is None
    assert _serving(tmp_path) == "sha256:new"


@pytest.mark.parametrize("store", STORES)
def test_without_the_stand_image_a_stop_failure_is_said_truthfully(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[1], store=store, old_in_store=False, stop_result=1)
    assert r.returncode == 1
    last = r.stderr.splitlines()[-1]
    assert last.startswith("ROLLBACK FAILED:") and "no previous image" in last
    assert "the database was not restored: the new container could not be stopped" in last
    assert (live / "data" / "app.db").read_text() == "migrated by the new image"
    assert len([c for c in _docker_calls(tmp_path) if " up " in c]) == 1


@pytest.mark.parametrize("store", STORES)
def test_without_the_stand_image_or_a_database_the_note_is_true(tmp_path, store):
    srv = _stand(tmp_path, database=False)
    r = _release(tmp_path, srv, up_results=[1], store=store, old_in_store=False)
    assert r.returncode == 1
    assert "no database file yet: nothing to copy" in r.stdout
    last = r.stderr.splitlines()[-1]
    assert last.startswith("ROLLBACK FAILED:") and "no previous image" in last
    assert "the database was not touched (there was no copy)" in last
    calls = _docker_calls(tmp_path)
    assert not [c for c in calls if c.startswith("run --rm")]
    assert not (srv / "data" / "app.db").exists()


@pytest.mark.parametrize("store", STORES)
def test_a_build_that_gives_the_running_image_keeps_it(tmp_path, live, store):
    r = _release(tmp_path, live, up_results=[0], store=store, build_same=True)
    assert r.returncode == 0, r.stderr
    assert _tag(tmp_path, "latest") == _tag(tmp_path, "previous") == "sha256:old"
    assert _serving(tmp_path) == "sha256:old"
    assert _tag(tmp_path, "rollback-pending") is None
    rmis = [c for c in _docker_calls(tmp_path) if c.startswith("rmi")]
    assert "rmi sha256:old" not in rmis
    assert rmis == (["rmi sha256:older"] if store == "classic" else [])
