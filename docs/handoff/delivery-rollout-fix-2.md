# Delivery Task 1 — fix round 2

Source: the scoped re-review of b80ccdc. Findings 1–10 of round 1 are ADDRESSED (probed: long paths 404,
headers, the offline stand from `.env.example`, the marker refusal against temp directories, the lock held
for the whole run, the database copy consistent on a WAL database, the rollback order). Two Important
defects in the new root-run code, and minors; all ruled on. The controller will not run this script on the
server until this round is re-reviewed. Tests first; one `fix:` commit with explicit paths.

## Important

1. **The prune loop runs `rm -rf` as root on names that a process inside the container can choose.**
   `for old in $(ls -1d "$dir"/data/backup/*/ | sort -r | tail -n +4); do run rm -rf "$old"` — `data/` is
   owned by the app's uid and bind-mounted into the container, the command substitution is unquoted, so a
   directory named `0 .ssh` or `0 *` under `data/backup/` splits into words and the loop removes `.ssh/` or
   whatever the glob matches RELATIVE TO ROOT'S HOME. Reproduced by the reviewer with a fake home.
   Ruling:
   - Only directories whose name is exactly the stamp the script itself writes are ever listed, sorted or
     removed: iterate a bash glob of that exact shape (for example `"$dir"/data/backup/2[0-9][0-9][0-9]…Z`),
     check each name again with a `case` pattern, and remove with `rm -rf -- "$dir/data/backup/$name"` built
     from the validated name — never a path that came out of word splitting. No `ls` parsing, no unquoted
     substitution anywhere in the remote functions (audit every one).
   - Anything else found under `data/backup/` is left alone and reported in one line.
   - The restore never writes through a planted link: refuse when `data/app.db` (or the backup's `app.db`) is
     a symlink or not a regular file; `rm -f --` the destination and its `-wal`/`-shm` before the copy; copy
     with `cp --no-dereference`/`install -m 644 -o 10001 -g 10001` to an explicit regular-file target.
   - `data/backup` is `chmod 700` (owner: the app's uid).
   Tests with the real functions and a temp directory: decoys named `0 .ssh`, `0 *`, `keep`, `zz manual`, a
   symlink named like a stamp pointing outside, and a canary directory next to the working directory — after
   the prune the canary and every decoy still exist, only the oldest true stamps are gone, and exactly three
   true stamps remain; a restore over a planted symlink is refused and the link's target is untouched.
2. **The backup gate blocks the natural re-run after a failed first rollout.** `docker exec` fails on a
   restarting or stopped container, so `release` stops with «database copy failed». Ruling: the copy does not
   depend on the container's state — when a database file exists and an image of the stand exists, run the
   same SQLite backup in a throw-away container of that image (`docker run --rm --network none --user
   10001:10001 -v "$dir/data:/app/data" <image id> python -c …`); a stand whose container exists but is
   stopped or restarting is NOT treated as a first rollout (use the container list including stopped ones);
   when there is no database file there is nothing to copy and the rollout goes on; a real failure of the
   copy prints Docker's own error and stops before the swap. Tests: a restarting container, a stopped one,
   no database file, a failing copy.

## Minor (ruled «fix»)

3. On a first rollout the directory and the marker are created FIRST, in one step, before anything else is
   made in it — a rollout killed right after cannot leave an unmarked non-empty directory.
4. The final line of a rollback tells the truth: «ROLLED BACK» only when the previous image is healthy AND
   the database step did what it says (restored from <path>, or «the database was not touched» when there
   was no copy); a failed restore or `chown` is reported as a failed rollback, exit 1.
5. After a rollback the failed new image is removed by its id (never a prune; skipped when it is `:latest` or
   `:previous`).
6. The lock: `ServerAliveInterval=15` and `ServerAliveCountMax=4` on the lock session; when the lock is not
   obtained the ssh/flock error text is shown; `deploy/README.md` says how to clear a stale lock (who holds
   it, how to check, what to remove) and names the lock file by `DIR`, not a hard-coded path; the local temp
   directory is removed on exit, also after a signal.
7. The web module leaves `/api/*` answers exactly as the API made them (the two headers are added only to
   answers for paths outside `/api`); a test compares an unknown `/api/…` 404 with the API's own.
8. `/a/<300 characters>/c` is a 404 like `/<300 characters>`.

## Ruled «stays»

A dropped link in the middle of `release` may leave the swap unfinished (no detached remote run): say so in
`deploy/README.md` with what to check afterwards. `nice` affects only the client. Backups are readable like
the live database until item 1's `chmod`.

Note on the tree: HEAD is b80ccdc (nothing merged since).

Finish: `uv run pytest -q` once, both ruff commands, `bash -n deploy/rollout.sh`, `shellcheck` if installed,
`deploy/rollout.sh --dry-run root@example.invalid`. NEVER connect to the stand server. Append «Fix round 2»
to task-1-report.md BEFORE the final reply, with the full text of the remote functions as they are now.
