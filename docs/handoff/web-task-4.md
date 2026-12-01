# Web Task 4 — motion, small screens, end-to-end smoke test

The step list is «Task 4» of `docs/superpowers/plans/2026-11-28-web-app.md`; the «Motion» table and the
layout rules of its «Design» section bind. Started in commit `wip(web)` (regenerated API types with
`drafts`, the `refused` step label, a reduced-motion test, a stamp hook); everything below is still open
unless the code already shows it.

## Facts

- The backend serves the built client itself (`app/api/web.py`, setting `WEB_DIST`), so the smoke test needs
  ONE server: build the client, then from the repository root
  `LLM_OFFLINE=true STAND_NOW=2026-12-02T08:00:00+09:00 DB_PATH=web/.tmp/e2e.db WEB_DIST=web/dist uv run uvicorn app.api.main:create_app --factory --port 8020`
  through Playwright's `webServer`, with a fresh database file for every run. Every reply has `offline: true`.
- Motion already in code (verify each): `Aurora` and `BlurText` on sign-in, `ShinyText` while a turn runs
  (written by hand after the React Bits component — the licence note says so), the turn line's 60 ms
  stagger, `CountUp` in the journal counter and the model's remaining requests, `ClickSpark` with the stamp on
  confirmation, the Astryx `Stepper` for the publication steps (settled: not the React Bits one). With
  `prefers-reduced-motion: reduce` the WebGL background is not mounted, nothing runs longer than a short
  fade, the turn line renders all nodes at once; the background unmounts after sign-in and pauses when the
  tab is hidden.
- Small screens: walk every screen at 390 px in both themes with long content — a full assignment in a reply
  and in a preview card, a 60 KiB work, a long SQL line, long titles, many audit rows, the stand's switches;
  no sideways scroll, no clipped labels, main actions at least 44 px, the composer and confirm buttons
  reachable, drawers closing.
- Smoke test `web/e2e/smoke.spec.ts`, `web/playwright.config.ts`, `npm run e2e`, Chromium only: sign-in →
  «Что у меня сегодня?» (two lessons) → «Что сдавать по JOIN?» then the quick reply «Анализ данных» →
  «Подготовь план занятия и задание по JOIN для ИС-21» (two draft cards, the line of the turn) →
  «Срок сдачи 06.12.2026 в 18:00, опубликуй задание» (the preview card) → «Подтвердить публикацию» (the
  stamp, the record id) → the journal shows one record → «Сделай слайды по JOIN для ИС-21» (a file card; the
  download is a PPTX) → attach `app/demo/data/submissions/practice4-partial.sql`, «Проверь работу по
  практике 4 для ИС-21» (the review card, 3 из 10). Assert by role and text. Green three times in a row.
- CI: add one job `e2e` to `.github/workflows/ci.yml` (Python with uv, Node, `npm ci`,
  `npx playwright install --with-deps chromium`, build, `npm run e2e`; upload the report on failure); do not
  change the other jobs.

## Deferred minors of the earlier web reviews (fix the ones the work touches)

- A repeated section title in one material gives duplicate ids and two highlights; titles with inline markup
  do not match.
- Headings in the material view remount on every render and re-scroll to the hash after a save.
- Publications sorted by comparing ISO strings — sort by parsed time.
- A structured 5xx on confirm says «Публикация не подтверждена» though the result is unknown.
- `beforeunload` sets no `returnValue` (older Safari).
- «Показать актуальную версию» drops focus.
- The inline theme script needs a nonce if a strict CSP is added; a second `main` landmark on the error page.
- The 401 / stand-reset sign-out with an open editor has no test; `expectAnnounced` cannot detect duplicates.
