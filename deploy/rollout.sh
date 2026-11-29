#!/usr/bin/env bash
# Roll the stand out: build the web client here, copy the release to the server,
# build the image there and swap the container, keeping the previous one on failure.
#
#   deploy/rollout.sh [--dry-run] [--public-url https://...] HOST [DIR]
#
# HOST is an ssh destination (user@host); DIR defaults to /opt/teacher-assistant.
# Every command is printed before it runs; the server's .env is never copied or printed.
# Local side: macOS or Linux (bash 3.2+, npm, rsync, ssh). Server side: Linux, bash, flock, Docker.
set -euo pipefail

DRY_RUN=0
HOST=""
LOCK_PID=""
LOCK_TMP=""

usage() {
    sed -n '2,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit "${1:-2}"
}

die() {
    printf 'rollout: %s\n' "$*" >&2
    exit 1
}

say() {
    printf '\n==> %s\n' "$*"
}

# Print a command, then run it (unless this is a dry run).
run() {
    printf '+'
    printf ' %q' "$@"
    printf '\n'
    if [ "$DRY_RUN" = 1 ]; then
        return 0
    fi
    "$@"
}

# ssh that never waits for a password prompt or a dead host.
ssh_to() {
    ssh -o BatchMode=yes -o ConnectTimeout=10 "$@"
}

# ---- Functions that run on the server (sent over ssh by `remote`) ----

# The proxy network must exist; DIR must be ours (empty, absent or marked), so a wrong DIR
# is never synced into with --delete; ./data must belong to the image's user (uid 10001).
prepare_server() {
    local dir=$1 network=$2
    local marker="$dir/.teacher-assistant"
    run docker network inspect --format '{{.Name}}' "$network"
    if [ -d "$dir" ] && [ ! -e "$marker" ] && [ -n "$(ls -A "$dir")" ]; then
        printf 'refusing %s: not empty and without the marker %s; nothing was changed\n' \
            "$dir" "$marker" >&2
        return 1
    fi
    run mkdir -p "$dir/app" "$dir/web/dist" "$dir/deploy" "$dir/data"
    if [ ! -e "$marker" ]; then
        run touch "$marker"
    fi
    run chown -R 10001:10001 "$dir/data"
}

# Create DIR/.env from deploy/server.env.example once; an existing file is left as it is.
# The access code is generated here, written to the file and never printed.
create_settings() {
    local dir=$1 public_url=$2
    local env_file="$dir/.env" template="$dir/deploy/server.env.example" code tmp line
    if [ -e "$env_file" ]; then
        printf 'settings file exists, left unchanged: %s\n' "$env_file"
        return 0
    fi
    [ -f "$template" ] || {
        printf 'missing %s\n' "$template" >&2
        return 1
    }
    code=$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')
    [ "${#code}" -eq 12 ] || {
        printf 'could not generate the access code\n' >&2
        return 1
    }
    tmp=$(mktemp "$dir/.env.XXXXXX")
    if ! {
        chmod 600 "$tmp" &&
            while IFS= read -r line || [ -n "$line" ]; do
                case $line in
                    DEMO_ACCESS_CODE=*) printf 'DEMO_ACCESS_CODE=%s\n' "$code" ;;
                    PUBLIC_BASE_URL=*) printf 'PUBLIC_BASE_URL=%s\n' "$public_url" ;;
                    *) printf '%s\n' "$line" ;;
                esac
            done <"$template" >"$tmp" &&
            mv "$tmp" "$env_file"
    }; then
        rm -f "$tmp"
        printf 'could not write %s; nothing was left behind\n' "$env_file" >&2
        return 1
    fi
    printf 'settings file created: %s (mode 600, access code generated, GIGACHAT_API_KEY empty)\n' \
        "$env_file"
}

# Tag the running image :previous, build the new one, copy the database, start the new
# container and wait for its health check. If it does not become healthy: stop it, put the
# database copy back, start :previous again and fail.
release() {
    local dir=$1 network=$2
    local image=teacher-assistant-app wait=120 running="" count superseded backup="" stamp old
    local compose=(env "PROXY_NETWORK=$network" docker compose -p teacher-assistant
        --project-directory "$dir" -f "$dir/deploy/compose.server.yml")
    running=$("${compose[@]}" ps -q app)
    count=$(printf '%s' "$running" | grep -c . || true)
    if [ "$count" -gt 1 ]; then
        printf 'found %s app containers, expected at most one; nothing was changed\n' "$count" >&2
        return 1
    fi
    superseded=$(docker image inspect --format '{{.Id}}' "$image:previous" 2>/dev/null || true)
    if [ -n "$running" ]; then
        run docker image tag "$(docker inspect --format '{{.Image}}' "$running")" "$image:previous"
    fi

    if ! run nice -n 19 "${compose[@]}" build app; then
        printf 'build failed: the running container is unchanged\n' >&2
        return 1
    fi

    if [ -n "$running" ]; then
        # An online SQLite backup taken by the running container (consistent with its WAL).
        stamp=$(date -u +%Y%m%dT%H%M%SZ)
        backup="$dir/data/backup/$stamp"
        if ! run docker exec "$running" python -c 'import os, sqlite3, sys; src, out = sys.argv[1:3]; ok = os.path.exists(src); ok and os.makedirs(out, exist_ok=True); ok and sqlite3.connect(src).backup(sqlite3.connect(os.path.join(out, "app.db")))' /app/data/app.db "/app/data/backup/$stamp"; then
            printf 'database copy failed: the running container is unchanged\n' >&2
            return 1
        fi
        for old in $(ls -1d "$dir"/data/backup/*/ 2>/dev/null | sort -r | tail -n +4); do
            run rm -rf "$old"
        done
    fi

    if run "${compose[@]}" up -d --no-build --wait --wait-timeout "$wait" app; then
        printf 'the new container is healthy\n'
        if [ -n "$superseded" ] &&
            [ "$superseded" != "$(docker image inspect --format '{{.Id}}' "$image:previous")" ] &&
            [ "$superseded" != "$(docker image inspect --format '{{.Id}}' "$image:latest")" ]; then
            run docker rmi "$superseded" || true
        fi
        return 0
    fi

    printf 'the new container did not become healthy within %s s\n' "$wait" >&2
    run "${compose[@]}" logs --no-color --tail 40 app >&2 || true
    if [ -z "$running" ]; then
        printf 'first rollout: there is no previous image to go back to\n' >&2
        return 1
    fi
    run "${compose[@]}" stop app || true
    if [ -f "$backup/app.db" ]; then
        run rm -f "$dir/data/app.db-wal" "$dir/data/app.db-shm" || true
        run cp "$backup/app.db" "$dir/data/app.db" || printf 'could not restore the database\n' >&2
        run chown 10001:10001 "$dir/data/app.db" || true
    fi
    run docker image tag "$image:previous" "$image:latest" || true
    if run "${compose[@]}" up -d --no-build --wait --wait-timeout "$wait" app; then
        printf 'ROLLED BACK: the previous image is serving again (database from %s)\n' \
            "${backup:-nowhere: there was none}" >&2
    else
        printf 'ROLLBACK FAILED: the previous image is not healthy either\n' >&2
    fi
    return 1
}

# Run one of the functions above on the server: their definitions go through ssh's stdin.
remote() {
    printf '+ ssh %q bash -s   # on the server:' "$HOST"
    printf ' %q' "$@"
    printf '\n'
    if [ "$DRY_RUN" = 1 ]; then
        declare -f "$1" | sed 's/^/    | /'
        return 0
    fi
    {
        printf 'set -euo pipefail\nDRY_RUN=0\n'
        declare -f run prepare_server create_settings release
        printf '%q ' "$@"
        printf '\n'
    } | ssh_to "$HOST" bash -s
}

# ---- One rollout at a time: an ssh session holds flock on DIR/.rollout.lock ----

hold_lock() {
    local dir=$1 lock tries=0
    lock=$(printf '%q' "$dir/.rollout.lock")
    printf '+ ssh %q flock -n %s   # held until this rollout ends\n' "$HOST" "$lock"
    if [ "$DRY_RUN" = 1 ]; then
        return 0
    fi
    LOCK_TMP=$(mktemp -d "${TMPDIR:-/tmp}/rollout.XXXXXX")
    mkfifo "$LOCK_TMP/in"
    trap release_lock EXIT
    # The remote side keeps the lock until its stdin (this fifo) closes or the link drops.
    ssh_to "$HOST" "exec 9>>$lock && flock -n 9 && echo locked && exec cat >/dev/null" \
        <"$LOCK_TMP/in" >"$LOCK_TMP/out" 2>&1 &
    LOCK_PID=$!
    exec 8>"$LOCK_TMP/in"
    while [ "$tries" -lt 150 ]; do
        if grep -qx locked "$LOCK_TMP/out"; then
            return 0
        fi
        kill -0 "$LOCK_PID" 2>/dev/null ||
            die "could not take $dir/.rollout.lock: another rollout is running, or ssh failed"
        sleep 0.2
        tries=$((tries + 1))
    done
    die "timed out taking $dir/.rollout.lock"
}

release_lock() {
    if [ -n "$LOCK_PID" ]; then
        exec 8>&-
        wait "$LOCK_PID" 2>/dev/null || true
        LOCK_PID=""
    fi
    if [ -n "$LOCK_TMP" ]; then
        rm -rf "$LOCK_TMP"
        LOCK_TMP=""
    fi
}

# ---- The rollout ----

copy_release() {
    local dir=$1
    local opts=(-az --no-owner --no-group -e "ssh -o BatchMode=yes -o ConnectTimeout=10"
        --exclude '.env*' --exclude '__pycache__' --exclude '.DS_Store')
    run rsync "${opts[@]}" --delete app/ "$HOST:$dir/app/"
    run rsync "${opts[@]}" --delete web/dist/ "$HOST:$dir/web/dist/"
    run rsync "${opts[@]}" --delete deploy/ "$HOST:$dir/deploy/"
    run rsync "${opts[@]}" pyproject.toml uv.lock .python-version "$HOST:$dir/"
}

main() {
    local dir="/opt/teacher-assistant" public_url="" dir_given=0
    local network="${PROXY_NETWORK:-chinatradeco-site_default}"
    while [ $# -gt 0 ]; do
        case $1 in
            --dry-run) DRY_RUN=1 ;;
            --public-url)
                [ $# -ge 2 ] || die "--public-url needs a value"
                public_url=$2
                shift
                ;;
            --public-url=*) public_url=${1#--public-url=} ;;
            -h | --help) usage 0 ;;
            -*) die "unknown option: $1" ;;
            *)
                if [ -z "$HOST" ]; then
                    HOST=$1
                elif [ "$dir_given" = 0 ]; then
                    dir=$1
                    dir_given=1
                else
                    die "too many arguments"
                fi
                ;;
        esac
        shift
    done

    [ -n "$HOST" ] || usage
    case $HOST in *[!A-Za-z0-9._@-]* | -*) die "unexpected characters in HOST: $HOST" ;; esac
    case $dir in
        /*[!A-Za-z0-9._/-]* | *..* | /) die "DIR must be a plain absolute path: $dir" ;;
        /?*) ;;
        *) die "DIR must be absolute: $dir" ;;
    esac
    case $network in *[!A-Za-z0-9._-]* | '') die "unexpected PROXY_NETWORK: $network" ;; esac
    if [ -n "$public_url" ]; then
        case $public_url in
            *[!A-Za-z0-9._:/-]*) die "unexpected characters in --public-url" ;;
            https://?*) public_url=${public_url%/} ;;
            *) die "--public-url must start with https://" ;;
        esac
    fi

    cd "$(dirname "${BASH_SOURCE[0]}")/.."
    [ -f pyproject.toml ] && [ -d app ] && [ -d web ] || die "run it from the repository"
    if [ "$DRY_RUN" = 1 ]; then
        say "dry run: nothing is built, copied or started"
    else
        local tool
        for tool in npm rsync ssh; do
            command -v "$tool" >/dev/null || die "$tool is not installed"
        done
    fi

    say "Build the web client here"
    run npm --prefix web ci
    run npm --prefix web run build
    if [ "$DRY_RUN" = 0 ] && [ ! -f web/dist/index.html ]; then
        die "web/dist/index.html is missing after the build"
    fi

    say "Prepare $HOST:$dir"
    remote prepare_server "$dir" "$network"

    say "Take the rollout lock"
    hold_lock "$dir"

    say "Copy the release (never .env, .git, data/, tests or node_modules)"
    copy_release "$dir"

    say "Settings file on the server (created on the first rollout only)"
    remote create_settings "$dir" "$public_url"

    say "Build the image on the server and swap the container"
    remote release "$dir" "$network"

    release_lock
    say "Done: the stand answers on its proxy alias teacher-assistant-app:8000"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    main "$@"
fi
