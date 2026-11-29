#!/usr/bin/env bash
# Roll the stand out: build the web client here, copy the release to the server,
# build the image there and swap the container, keeping the previous one on failure.
#
#   deploy/rollout.sh [--dry-run] [--public-url https://...] HOST [DIR]
#
# HOST is an ssh destination (user@host); DIR defaults to /opt/teacher-assistant.
# Every command is printed before it runs; the server's .env is never copied or printed.
# Local side: macOS or Linux (bash 3.2+, npm, rsync, ssh). Server side: Linux, bash, Docker Compose.
set -euo pipefail

DRY_RUN=0
HOST=""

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

# ---- Functions that run on the server (sent over ssh by `remote`) ----

# The proxy network must exist, the release directories too, and ./data must belong to
# the image's non-root user (uid 10001), or SQLite cannot write the database.
prepare_server() {
    local dir=$1 network=$2
    run docker network inspect --format '{{.Name}}' "$network"
    run mkdir -p "$dir/app" "$dir/web/dist" "$dir/deploy" "$dir/data"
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
    chmod 600 "$tmp"
    while IFS= read -r line || [ -n "$line" ]; do
        case $line in
            DEMO_ACCESS_CODE=*) printf 'DEMO_ACCESS_CODE=%s\n' "$code" ;;
            PUBLIC_BASE_URL=*) printf 'PUBLIC_BASE_URL=%s\n' "$public_url" ;;
            *) printf '%s\n' "$line" ;;
        esac
    done <"$template" >"$tmp"
    mv "$tmp" "$env_file"
    printf 'settings file created: %s (mode 600, access code generated, GIGACHAT_API_KEY empty)\n' \
        "$env_file"
}

# Tag the running image as :previous, build the new one, start it and wait for its health
# check; if it does not become healthy, start :previous again and fail.
release() {
    local dir=$1 network=$2 image=teacher-assistant-app wait=120 running=""
    local compose=(env "PROXY_NETWORK=$network" docker compose
        --project-directory "$dir" -f "$dir/deploy/compose.server.yml")
    running=$("${compose[@]}" ps -q app)
    if [ -n "$running" ]; then
        run docker image tag "$(docker inspect --format '{{.Image}}' "$running")" "$image:previous"
    fi
    if ! run "${compose[@]}" build app; then
        printf 'build failed: the running container is unchanged\n' >&2
        return 1
    fi
    if run "${compose[@]}" up -d --no-build --wait --wait-timeout "$wait" app; then
        printf 'the new container is healthy\n'
        return 0
    fi
    printf 'the new container did not become healthy within %s s\n' "$wait" >&2
    run "${compose[@]}" logs --no-color --tail 40 app >&2 || true
    if [ -z "$running" ]; then
        printf 'first rollout: there is no previous image to go back to\n' >&2
        return 1
    fi
    run docker image tag "$image:previous" "$image:latest"
    if run "${compose[@]}" up -d --no-build --wait --wait-timeout "$wait" app; then
        printf 'ROLLED BACK: the previous image is serving again\n' >&2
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
    } | ssh "$HOST" bash -s
}

# ---- The rollout ----

copy_release() {
    local dir=$1
    local opts=(-az --exclude '.env*' --exclude '__pycache__' --exclude '.DS_Store')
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
            https://?* | http://?*) public_url=${public_url%/} ;;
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

    say "Copy the release (never .env, .git, data/, tests or node_modules)"
    copy_release "$dir"

    say "Settings file on the server (created on the first rollout only)"
    remote create_settings "$dir" "$public_url"

    say "Build the image on the server and swap the container"
    remote release "$dir" "$network"

    say "Done: the stand answers on its proxy alias teacher-assistant-app:8000"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    main "$@"
fi
