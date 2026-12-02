#!/usr/bin/env bash
# Roll the stand out: build the web client here, copy the release to the server,
# build the image there and swap the container, keeping the previous one on failure.
#
#   deploy/rollout.sh [--dry-run] [--allow-dirty] [--public-url https://...] HOST [DIR]
#
# HOST is an ssh destination (user@host); DIR defaults to /opt/teacher-assistant.
# Run it from a git checkout. Uncommitted changes to what is copied (app/, web/, deploy/,
# pyproject.toml, uv.lock, .python-version) are refused unless --allow-dirty is given.
# Commands that change the stand are printed before they run, except the write of the
# settings file (DIR/.env, created once) and the opening of the lock file; read-only queries
# (git, docker inspect and ps, file tests on the server) are not printed. The script never
# reads, copies or prints the server's .env.
# Local side: macOS or Linux (bash 3.2+, npm, rsync, ssh). Server side: Linux, bash, flock, Docker.
set -euo pipefail

DRY_RUN=0
HOST=""
LOCK_PID=""
LOCK_TMP=""
# The image's user (Dockerfile: uid and gid 10001), owner of ./data on the server.
APP_UID=10001
APP_GID=10001

usage() {
    sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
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
#
# They run as root on a shared server, partly over ./data, which the app's container can
# write: every path is quoted, built from DIR and fixed or validated names, and links planted
# there are never followed.

# Read-only, run before anything is built: DIR must be ours (absent, empty or holding the
# marker as a regular file), so a wrong DIR is never synced into with --delete.
check_target() {
    local dir=$1
    local marker="$dir/.teacher-assistant"
    if [ -L "$dir" ] || { [ -e "$dir" ] && [ ! -d "$dir" ]; }; then
        printf 'refusing %s: not a directory; nothing was changed\n' "$dir" >&2
        return 1
    fi
    if [ -d "$dir" ] && { [ -L "$marker" ] || [ ! -f "$marker" ]; } &&
        [ -n "$(ls -A -- "$dir")" ]; then
        printf 'refusing %s: not empty and without the marker file %s; nothing was changed\n' \
            "$dir" "$marker" >&2
        printf 'if this directory is the stand, mark it once and run the rollout again:\n' >&2
        printf '    ssh %s touch %s\n' "${HOST:-HOST}" "$marker" >&2
        return 1
    fi
}

# The proxy network must exist; DIR must be ours (check_target); ./data must belong to the
# image's user.
prepare_server() {
    local dir=$1 network=$2
    local marker="$dir/.teacher-assistant"
    run docker network inspect --format '{{.Name}}' "$network"
    check_target "$dir" || return 1
    if [ -L "$marker" ] || [ ! -f "$marker" ]; then
        # Absent or empty: the directory and its marker first, before anything else in it.
        run mkdir -p -- "$dir"
        run touch -- "$marker"
    fi
    if [ -L "$dir/data" ]; then
        printf 'refusing: %s is a symbolic link\n' "$dir/data" >&2
        return 1
    fi
    run mkdir -p -- "$dir/app" "$dir/web/dist" "$dir/deploy" "$dir/data"
    # -h: links inside ./data are changed themselves, never what they point to.
    run chown -R -h -- "$APP_UID:$APP_GID" "$dir/data"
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
        rm -f -- "$tmp"
        printf 'could not write %s; nothing was left behind\n' "$env_file" >&2
        return 1
    fi
    printf 'settings file created: %s (mode 600, access code generated, GIGACHAT_API_KEY empty)\n' \
        "$env_file"
}

# Copy the database into data/backup/STAMP/app.db with SQLite's online backup, run in a
# throw-away container of IMAGE (so the stand's own container may be stopped or restarting).
# Without a database file there is nothing to copy.
backup_database() {
    local dir=$1 stamp=$2 image=$3
    local db="$dir/data/app.db" backups="$dir/data/backup"
    if [ -L "$dir/data" ]; then
        printf 'refusing: %s is a symbolic link; nothing was swapped\n' "$dir/data" >&2
        return 1
    fi
    if [ ! -e "$db" ] && [ ! -L "$db" ]; then
        printf 'no database file yet: nothing to copy\n'
        return 0
    fi
    if [ -L "$db" ] || [ ! -f "$db" ]; then
        printf 'refusing: %s is not a regular file; nothing was swapped\n' "$db" >&2
        return 1
    fi
    if [ -L "$backups" ] || { [ -e "$backups" ] && [ ! -d "$backups" ]; }; then
        printf 'refusing: %s is not a directory; nothing was swapped\n' "$backups" >&2
        return 1
    fi
    # mkdir fails on a link planted since the check above; chown -h never follows one.
    if [ ! -d "$backups" ]; then
        run mkdir -m 700 -- "$backups" || return 1
        run chown -h -- "$APP_UID:$APP_GID" "$backups" || return 1
    fi
    # An existing one is closed from inside: `.` is the directory entered, never a link.
    # pwd -P asks the kernel; $PWD is the string bash resolved before its chdir.
    if ! (cd -P -- "$dir" && top=$(/bin/pwd -P) && cd -P -- data/backup &&
        [ "$(/bin/pwd -P)" = "$top/data/backup" ] &&
        printf '  in %s:\n' "$top/data/backup" && run chmod -- 700 .); then
        printf 'refusing: %s is not a real directory; nothing was swapped\n' "$backups" >&2
        return 1
    fi
    if ! run docker run --rm --network none --user "$APP_UID:$APP_GID" --memory 256m \
        --pids-limit 64 --cap-drop ALL --security-opt no-new-privileges \
        -v "$dir/data:/app/data" "$image" python -c 'import os, sqlite3, sys; src, out = sys.argv[1:3]; os.makedirs(out); copy = sqlite3.connect(os.path.join(out, "app.db")); sqlite3.connect(src).backup(copy); copy.close()' \
        /app/data/app.db "/app/data/backup/$stamp"; then
        printf 'database copy failed (Docker said why above): nothing was swapped\n' >&2
        return 1
    fi
    if [ -L "$backups/$stamp" ] || [ -L "$backups/$stamp/app.db" ] ||
        [ ! -f "$backups/$stamp/app.db" ]; then
        printf 'database copy missing in %s: nothing was swapped\n' "$backups/$stamp" >&2
        return 1
    fi
    printf 'database copied to %s\n' "$backups/$stamp/app.db"
}

# Keep the newest three copies. Only real directories whose name is exactly a stamp this
# script writes are ever removed; anything else under data/backup is left alone.
prune_backups() (
    local dir backups="$1/data/backup" keep="${2-}" path name others=0 count=0 need
    local LC_ALL=C stamps=()
    [ -e "$backups" ] || [ -L "$backups" ] || return 0
    # Delete relative to the directory entered here and compared with its real path: a link
    # in place of data or data/backup, or a rename of either, cannot redirect a deletion.
    # pwd -P asks the kernel; $PWD is the string bash resolved before its chdir.
    if ! { cd -P -- "$1" && dir=$(/bin/pwd -P) && cd -P -- data/backup &&
        [ "$(/bin/pwd -P)" = "$dir/data/backup" ]; }; then
        printf 'refusing to prune: %s is not a real directory\n' "$backups" >&2
        return 1
    fi
    for path in ./[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z; do
        name=${path##*/}
        case $name in
            [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z) ;;
            *) continue ;;
        esac
        if [ -d "$path" ] && [ ! -L "$path" ]; then
            stamps[count]=$name
            count=$((count + 1))
        fi
    done
    for path in ./* ./.[!.]* ./..?*; do
        if [ -e "$path" ] || [ -L "$path" ]; then
            others=$((others + 1))
        fi
    done
    others=$((others - count))
    # The copy this rollout has just made (KEEP) is never removed, whatever its name sorts as.
    need=$((count - 3))
    if [ "$need" -gt 0 ]; then
        for name in "${stamps[@]}"; do
            [ "$need" -le 0 ] && break
            [ "$name" = "$keep" ] && continue
            printf '  in %s:\n' "$dir/data/backup"
            run rm -rf -- "./$name" || return 1
            need=$((need - 1))
        done
    fi
    if [ "$others" -gt 0 ]; then
        printf 'left alone in %s: %s entries that are not copies made by this script\n' \
            "$backups" "$others"
    fi
)

# Put data/backup/STAMP/app.db back as data/app.db (the app's container is stopped).
# Links are refused, never written through.
restore_database() {
    local dir=$1 stamp=$2
    local src="$dir/data/backup/$stamp/app.db" dst="$dir/data/app.db"
    if [ -L "$dir/data" ] || [ -L "$dir/data/backup" ] || [ -L "$dir/data/backup/$stamp" ] ||
        [ -L "$src" ] || [ ! -f "$src" ]; then
        printf 'refusing to restore: %s is not a regular file\n' "$src" >&2
        return 1
    fi
    if [ -L "$dst" ] || { [ -e "$dst" ] && [ ! -f "$dst" ]; }; then
        printf 'refusing to restore: %s is not a regular file\n' "$dst" >&2
        return 1
    fi
    # Through a temporary file moved over the live one last: a failure on the way leaves
    # data/app.db as it was.
    local tmp="$dst.restore"
    run rm -f -- "$tmp" &&
        run install -m 644 -o "$APP_UID" -g "$APP_GID" "$src" "$tmp" &&
        run rm -f -- "$dst-wal" "$dst-shm" &&
        run mv -f -- "$tmp" "$dst"
}

# Hold the stand's image with a tag, build the new image, make the held one :previous, copy
# the database, start the new container and wait for its health check. If it does not become
# healthy: stop it, put the database copy back, start :previous again and fail.
release() {
    local dir=$1 network=$2
    local image=teacher-assistant-app wait=120 existing count superseded old_image="" new_image
    local stamp copied="" ok=1 db_note held=0 lost=0 asked
    local compose=(env "PROXY_NETWORK=$network" docker compose -p teacher-assistant
        --project-directory "$dir" -f "$dir/deploy/compose.server.yml")
    # Stopped and restarting containers count too: such a stand is not a first rollout.
    existing=$("${compose[@]}" ps -a -q app)
    count=$(printf '%s' "$existing" | grep -c . || true)
    if [ "$count" -gt 1 ]; then
        printf 'found %s app containers, expected at most one; nothing was changed\n' "$count" >&2
        return 1
    fi
    superseded=$(docker image inspect --format '{{.Id}}' "$image:previous" 2>/dev/null || true)
    if [ -n "$existing" ]; then
        old_image=$(docker inspect --format '{{.Image}}' "$existing")
        if asked=$(docker image inspect --format '{{.Id}}' "$old_image" 2>&1); then
            # The containerd image store deletes an image the moment it loses its last tag,
            # and the build moves :latest off this one: hold it with a tag of its own first.
            if ! run docker image tag "$old_image" "$image:rollback-pending"; then
                printf 'could not hold the stand'"'"'s image with a tag: nothing was changed\n' >&2
                return 1
            fi
            held=1
        else
            case $asked in
                *"No such image"*)
                    # Already gone (the containerd store dropped it with its last tag, e.g.
                    # after an interrupted run): the container runs from its snapshot, but
                    # there is no image to go back to.
                    lost=1
                    old_image=""
                    printf 'the stand'"'"'s container runs an image that is no longer in the image store: if the new container does not become healthy, there will be no previous image to go back to\n' >&2
                    ;;
                *)
                    # Only "No such image" means the image left the store; a daemon that
                    # does not answer must not turn into a rollout without a way back.
                    printf '%s\n' "$asked" >&2
                    printf 'could not ask Docker about the stand'"'"'s image: nothing was changed\n' >&2
                    return 1
                    ;;
            esac
        fi
    fi

    # nice lowers the compose client only; the build itself runs in the Docker daemon.
    if ! run nice -n 19 "${compose[@]}" build app; then
        # The holding tag stays: harmless, and the next rollout overwrites it.
        printf 'build failed: the stand is unchanged\n' >&2
        return 1
    fi
    new_image=$(docker image inspect --format '{{.Id}}' "$image:latest")
    # Only after a successful build, so a failed one leaves the old :previous in place.
    if [ "$held" = 1 ]; then
        if ! run docker image tag "$image:rollback-pending" "$image:previous"; then
            printf 'could not tag the stand'"'"'s image :previous: nothing was swapped\n' >&2
            return 1
        fi
        # Untag only: :previous keeps the image.
        run docker image rm "$image:rollback-pending" || true
    fi

    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    backup_database "$dir" "$stamp" "${old_image:-$new_image}" || return 1
    if [ -f "$dir/data/backup/$stamp/app.db" ]; then
        copied=$stamp
    fi
    prune_backups "$dir" "$copied" || return 1
    if [ -n "$copied" ] && [ ! -f "$dir/data/backup/$copied/app.db" ]; then
        printf 'the new database copy is gone after pruning: nothing was swapped\n' >&2
        return 1
    fi

    if run "${compose[@]}" up -d --no-build --wait --wait-timeout "$wait" app; then
        printf 'the new container is healthy\n'
        # The store may have dropped it already when :previous moved: then nothing to remove.
        if [ -n "$superseded" ] &&
            [ "$superseded" != "$(docker image inspect --format '{{.Id}}' "$image:previous" 2>/dev/null)" ] &&
            [ "$superseded" != "$new_image" ] &&
            docker image inspect --format '{{.Id}}' "$superseded" >/dev/null 2>&1; then
            run docker rmi "$superseded" || true
        fi
        return 0
    fi

    printf 'the new container did not become healthy within %s s\n' "$wait" >&2
    run "${compose[@]}" logs --no-color --tail 40 app >&2 || true
    if [ -z "$existing" ]; then
        # Not left restarting on the shared proxy network.
        if run "${compose[@]}" stop app; then
            printf 'first rollout: there is no previous image to go back to; the new container was stopped\n' >&2
        else
            printf 'first rollout: there is no previous image to go back to; the new container could NOT be stopped\n' >&2
        fi
        return 1
    fi
    if ! run "${compose[@]}" stop app; then
        ok=0
        db_note="the database was not restored: the new container could not be stopped"
    elif [ -z "$copied" ]; then
        db_note="the database was not touched (there was no copy)"
    elif restore_database "$dir" "$copied"; then
        db_note="the database was restored from $dir/data/backup/$copied/app.db"
    else
        ok=0
        db_note="the database could NOT be restored from $dir/data/backup/$copied/app.db"
    fi
    if [ "$lost" = 1 ]; then
        printf 'ROLLBACK FAILED: there was no previous image to go back to (the stand'"'"'s image had left the image store); %s\n' \
            "$db_note" >&2
        return 1
    fi
    run docker image tag "$image:previous" "$image:latest" || ok=0
    run "${compose[@]}" up -d --no-build --wait --wait-timeout "$wait" app || ok=0
    # The failed new image, by its id: never a prune, never the image now serving, and not
    # when the store has already dropped it with its last tag.
    if [ "$new_image" != "$old_image" ] &&
        docker image inspect --format '{{.Id}}' "$new_image" >/dev/null 2>&1 &&
        [ "$new_image" != "$(docker image inspect --format '{{.Id}}' "$image:latest" 2>/dev/null)" ] &&
        [ "$new_image" != "$(docker image inspect --format '{{.Id}}' "$image:previous" 2>/dev/null)" ]; then
        run docker rmi "$new_image" || true
    fi
    if [ "$ok" = 1 ]; then
        printf 'ROLLED BACK: the previous image is serving again; %s\n' "$db_note" >&2
    else
        printf 'ROLLBACK FAILED: check the stand by hand; %s\n' "$db_note" >&2
    fi
    return 1
}

# Run one of the functions above on the server: their definitions go through ssh's stdin.
remote() {
    printf '+ ssh %q bash -s   # on the server:' "$HOST"
    printf ' %q' "$@"
    printf '\n'
    if [ "$DRY_RUN" = 1 ]; then
        case $1 in
            prepare_server) declare -f check_target prepare_server ;;
            release) declare -f backup_database prune_backups restore_database release ;;
            *) declare -f "$1" ;;
        esac | sed 's/^/    | /'
        return 0
    fi
    {
        printf 'set -euo pipefail\nDRY_RUN=0\nAPP_UID=%s\nAPP_GID=%s\nHOST=%q\n' \
            "$APP_UID" "$APP_GID" "$HOST"
        declare -f run check_target prepare_server create_settings backup_database \
            prune_backups restore_database release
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
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    # The remote side keeps the lock until its stdin (this fifo) closes or the link drops;
    # keep-alives notice a dead link within a minute.
    ssh_to -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$HOST" \
        "exec 9>>$lock && { flock -n 9 || { echo 'flock: $lock is held by another rollout' >&2; exit 1; }; } && echo locked && exec cat >/dev/null" \
        <"$LOCK_TMP/in" >"$LOCK_TMP/out" 2>&1 &
    LOCK_PID=$!
    exec 8>"$LOCK_TMP/in"
    while [ "$tries" -lt 150 ]; do
        if grep -qx locked "$LOCK_TMP/out"; then
            return 0
        fi
        if ! kill -0 "$LOCK_PID" 2>/dev/null; then
            sed 's/^/    /' "$LOCK_TMP/out" >&2
            die "could not take $dir/.rollout.lock (the reason is above)"
        fi
        sleep 0.2
        tries=$((tries + 1))
    done
    sed 's/^/    /' "$LOCK_TMP/out" >&2
    die "timed out taking $dir/.rollout.lock"
}

# Close the lock session (the remote side frees the lock) and remove the local fifo.
release_lock() {
    if [ -n "$LOCK_PID" ]; then
        exec 8>&-
        kill "$LOCK_PID" 2>/dev/null || true
        wait "$LOCK_PID" 2>/dev/null || true
        LOCK_PID=""
    fi
    if [ -n "$LOCK_TMP" ]; then
        rm -rf -- "$LOCK_TMP"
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
    local dir="/opt/teacher-assistant" public_url="" dir_given=0 allow_dirty=0 commit changes
    local network="${PROXY_NETWORK:-chinatradeco-site_default}"
    while [ $# -gt 0 ]; do
        case $1 in
            --dry-run) DRY_RUN=1 ;;
            --allow-dirty) allow_dirty=1 ;;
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

    # rsync copies the tree, not the commit: say which commit, and refuse anything else.
    say "What is rolled out"
    commit=$(git rev-parse --verify HEAD) || die "cannot tell the commit: not a git checkout?"
    changes=$(git status --porcelain -- app web deploy pyproject.toml uv.lock .python-version) ||
        die "git status failed"
    if [ -n "$changes" ]; then
        printf '%s\n' "$changes" | sed 's/^/    /'
        if [ "$DRY_RUN" = 0 ] && [ "$allow_dirty" = 0 ]; then
            die "uncommitted changes to what is copied (listed above): commit them, or pass --allow-dirty to roll out the tree as it is"
        fi
    fi
    printf 'rolling out commit %s%s\n' "$commit" "${changes:+ with the uncommitted changes listed above}"

    say "Check $HOST:$dir (read-only)"
    remote check_target "$dir"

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
