# Mobile App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A React Native (Expo) client in `mobile/` through which a teacher runs the same scenarios as in the web client from a phone: asks the assistant, reads the line of the turn, opens and edits drafts, confirms a publication, attaches a student's work, downloads the slides.

**Architecture:** An Expo Router application that talks only to the existing HTTP API (`/api/*`) with the bearer token of the demo sign-in. Server state lives in TanStack Query; the only client state is the token (SecureStore), the open conversation and small preferences. The look mirrors the web theme «Кафедра» through one tokens module; animation is Reanimated only.

**Tech Stack:** Expo SDK 58 (React Native 0.88, React 19.3), TypeScript strict, Expo Router, TanStack Query v5, `react-native-reanimated` 4 with `react-native-worklets`, `react-native-keyboard-controller`, `react-native-safe-area-context`, `expo-secure-store`, `expo-document-picker`, `expo-file-system` (new `File`/`Paths` API), `expo-sharing`, `expo-haptics`, `expo-network`, `expo-font` with `@expo-google-fonts/golos-text`, `literata`, `jetbrains-mono`, `@expo/vector-icons`, `jest-expo` with `@testing-library/react-native` 14. A development build on the iOS Simulator (`npx expo run:ios`); no Expo Go, no EAS.

**Spec:** the «Design» section below is binding. Look, texts, the reply rendering, the publication flow and the list of API routes per screen come from the «Design» section of `docs/superpowers/plans/2026-11-28-web-app.md` — where this plan is silent, the web Design decides. Versions, commands and API changes of the stack: `docs/research/06-react-native.md` (verified on 28.11.2026; items marked «not verified» there must be checked on the simulator, not assumed). The API contract: `web/src/api/schema.d.ts` (generated from the backend) and `README.md`. Scenarios: `docs/REQUIREMENTS.md`.

## Global Constraints

- All work happens in this worktree (`.worktrees/mobile`, branch `feat/mobile`), under `mobile/` and, for documents, `docs/`. Never touch `app/`, `web/`, `tests/`, `scripts/`, the other worktrees or the main checkout. `web/src/` is a read-only reference: port its pure modules (`api/types.ts`, `app/labels.ts`, `app/format.ts`, query keys) instead of inventing other names. Do not push.
- Native packages are added only with `npx expo install <pkg>` (the SDK pins versions). After adding a native package or changing a config plugin, rebuild with `npx expo run:ios`.
- The backend for development runs from this worktree without a model key, on its own port so it does not collide with the web track: `LLM_OFFLINE=true STAND_NOW=2026-12-02T08:00:00+09:00 DB_PATH=mobile/.tmp/dev.db uv run uvicorn app.api.main:create_app --factory --port 8010`. Never use a real model key and never read any `.env`. The app reads the base URL from `EXPO_PUBLIC_API_URL` (dot access only), default `http://localhost:8010`; `ios.infoPlist.NSAppTransportSecurity.NSAllowsLocalNetworking` is `true`.
- One simulator: «iPhone 17 Pro». Long commands (the first native build) run in the background; stop Metro, the backend and anything else you started before reporting.
- Interface language is Russian: sentence case, plain verbs, no all-caps labels, no arrows appended to button texts. A button names what happens («Подтвердить публикацию»), and the result uses the same word («Опубликовано»). Texts shared with the web client are the same sentences.
- Never show something as fact that the server did not return. Texts of replies, drafts and previews are rendered exactly as the API returns them; server error sentences are shown as given.
- The bearer token lives in `expo-secure-store`; it never appears in a URL, a log or `EXPO_PUBLIC_*`.
- Every animation respects Reduce Motion (`useReducedMotion`): with it on, nothing moves except a short fade.
- Touch targets at least 44 pt, text contrast at least 4.5:1 in both themes, Dynamic Type does not clip controls, every control has an accessibility label.
- `npm run lint`, `npm run typecheck` and `npm test` pass in `mobile/` after every task; `npx expo-doctor` reports no failed check.
- One commit per task, conventional prefix (`feat(mobile): …`), the implementer's own Co-Authored-By line.
- No placeholders: no `TODO`, no dead buttons, no lorem ipsum, no mocked server data in the shipped application.

## Review Focus

1. A stale or failed publication is never shown as published: after `409 stale_confirmation` the screen says the version is outdated, offers the current version and shows no «Опубликовано».
2. A `401` at any moment returns to the sign-in screen without losing the text typed in the composer.
3. A double tap on «Подтвердить публикацию» sends one request, and the button shows that it is working.
4. The composer stays above the keyboard and the last message stays visible when the keyboard opens, on a long conversation too.
5. Long texts (a full assignment in a reply, a 60 KiB submission, a long SQL line) scroll inside their block and never push the layout wider than the screen.

## Design

### Idea

The phone is the teacher's pocket copy of the desk: the same paper, ink, highlighter, green stamp and red pen as the web theme, the same **line of the turn** under every reply. A phone has no room for a side panel, so everything the web shows in the desk panel opens as a pushed screen or a bottom sheet.

### Tokens

One module `mobile/src/theme/tokens.ts` with the light and dark values of the web table (paper `#FAFBFD` / `#11151E`, surface `#F0F3F8` / `#1A2030`, ink `#172044` / `#E6EAF4`, graphite `#586079` / `#9BA4BC`, blue `#2A3FC0` / `#8C9BFF`, highlighter `#FFE14D` / `#E8C93A`, stamp green `#1B8457` / `#4CC38A`, red pen `#CC2F45` / `#FF7A8A`), a spacing scale and a type scale. No colour literal outside this module. The scheme follows the system (`userInterfaceStyle: "automatic"`). Golos Text for the interface, Literata for headings and for the bodies of drafts, previews, publications and materials (sheets have square corners and a hairline border), JetBrains Mono for SQL and code.

### Navigation

```text
sign-in
(app) tabs:  Чат | Расписание | Черновики | Ещё
  Чат        conversation; header button «Разговоры» opens the list; «Новый разговор»
  Расписание segmented: сегодня, завтра, неделя, следующее
  Черновики  list → sheet (read, versions, «Изменить», «Подготовить публикацию») → preview
  Ещё        Публикации, Работы, Файлы, Материалы, Журнал действий, Стенд, Выйти
```

The header of every tab shows the stand time and the model status in one quiet line («среда, 2 декабря, 08:00 · модель: офлайн-режим»), from `GET /api/health`, `GET /api/me` and `GET /api/model/usage`, exactly as the web top bar words them.

### Screens

Same content and API as the web Screens table, with these phone decisions:

| Screen | Phone decision |
|---|---|
| Вход | two role cards, the access code field, «Войти»; the headline fades in once |
| Чат | transcript as an inverted list; reply = text, notes, the line of the turn, cards; a `[n]` opens the source fragment in a bottom sheet; cards open pushed screens (draft sheet, preview, review table); files are saved through the share sheet |
| Composer | multi-line field stuck above the keyboard, «Отправить», a plus button with «Прикрепить работу» (document picker for `.sql`/`.txt` up to 64 KiB, or «Вставить текст») and «Шаблон слайдов» («Светлый» — `sage`, «Тёмный» — `midnight`); while a turn runs the field keeps its text and the button shows work |
| Черновики | rows (title, kind, course and group, version, deadline); filter chips by kind; the sheet shows the body as a paper sheet, versions in a list, editing in a form (title, body, group, deadline) |
| Предпросмотр | the four steps «Черновик», «Предпросмотр», «Подтверждение», «Опубликовано»; course, group, deadline, version, the text as a sheet; «Подтвердить публикацию», «Отменить»; states pending, published (green stamp), already published, stale, forbidden, cancelled; a feedback draft offers no publication |
| Публикации | the journal with the counter; a record opens as a sheet |
| Работы | list; «Загрузить работу» (picker or pasted text); «Проверить» opens the chat with the work attached |
| Файлы | generated presentations; «Скачать» downloads with the header and opens the share sheet |
| Материалы | documents by course; reading view; «Изменить» edits the Markdown text (`PUT`) |
| Журнал действий | rows: time, tool (Russian name), status, code |
| Стенд | switches «Расписание недоступно», «Материалы недоступны», «Требование PDF к практике 4»; «Сбросить демо-набор» with a confirmation; the model quota |

Every list has loading, empty (with the next action) and error states, and pull-to-refresh.

### The line of the turn

A horizontal rail under the reply, one node per trace step in order: a dot with the status glyph (tick, dash for «пусто», question mark for a clarification, cross for a refusal or failure) and the tool's Russian name under it; the rail wraps to a second row when the steps do not fit. A tap on a node opens a bottom sheet with the step's status in words, its detail code and its sources.

### Motion (Reanimated only)

| Place | Rule |
|---|---|
| Sign-in headline | fades in once |
| «Составляю ответ…» while a turn runs | a soft shimmer across the text, only while the request is in flight |
| The line of the turn | nodes appear one after another, 60 ms apart, once per reply |
| Counters (records in the journal, model requests left) | count to the new value |
| «Подтвердить публикацию» | a success haptic and the stamp «Опубликовано» pressing in with a spring; a plain fade with Reduce Motion |

Nothing else animates by itself.

---

### Task 1: Foundation — project, theme, API client, sign-in, tabs, schedule

**Files:**
- Create: `mobile/` (Expo project: `app.json`, `package.json`, `tsconfig.json`, `eslint.config.js`, `jest` preset), `mobile/src/app/` (`_layout.tsx`, `sign-in.tsx`, `(app)/_layout.tsx`, `(app)/index.tsx`, `(app)/schedule.tsx`, `(app)/drafts/index.tsx`, `(app)/more/index.tsx` and the screens it lists), `mobile/src/theme/`, `mobile/src/api/` (`client.ts`, `schema.d.ts`, `types.ts`, `queries/`), `mobile/src/session/`, `mobile/src/ui/` (text, button, row, sheet, state views), `mobile/README.md`
- Test: `mobile/src/**/*-test.tsx`

**Interfaces:**
- Consumes: the backend of this branch; `web/src/api/*`, `web/src/app/labels.ts`, `web/src/app/format.ts` as references.
- Produces: `api.get/post/patch/put/download` and `ApiError` with the server's `code` and Russian `message`; `useSession()` (`token`, `signIn(role, code)`, `signOut()`), a 401 anywhere signs out; `useTheme()` returning the tokens of the current scheme; `queryKeys`; UI primitives `AppText`, `Button`, `Row`, `PaperSheet`, `LoadingView`, `EmptyView`, `ErrorView`, `StatusLine`; `TOOL_LABELS`; formatters for dates in the stand's time zone. Complete screens: sign-in and schedule. The other screens exist as honest empty pages that say what will be there, with no dead controls.

- [ ] **Step 1: Create the project** with the SDK 58 default template, strict TypeScript, Expo Router in `src/app`, the fonts through the `expo-font` config plugin, `userInterfaceStyle: "automatic"`, the ATS key, and wire TanStack Query for React Native (`focusManager` on `AppState`, `onlineManager` on `expo-network`).
- [ ] **Step 2: Write the failing tests** (fetch mocked at the boundary with real response shapes): sign-in sends the role and the code and stores the token; a wrong code shows the server's sentence; a `401` on any query returns to sign-in; the schedule shows two lessons of 02.12.2026 with time, course, group and room, and the empty and error states; the status line shows the stand time and «модель: офлайн-режим».
- [ ] **Step 3: Implement** the client, the session, the theme and the two screens.
- [ ] **Step 4: Verify**: lint, typecheck, tests, `npx expo-doctor`; build and run on the simulator against the offline backend; sign in, open the schedule in both colour schemes; screenshots into `mobile/.tmp/shots/task-1/`; look at them and fix what looks wrong.
- [ ] **Step 5: Commit** — `feat(mobile): Expo project, theme, API client, sign-in and schedule`

### Task 2: The working screens

**Files:**
- Create: `mobile/src/app/(app)/drafts/[id].tsx`, `preview/[id].tsx`, `more/*` screens, `mobile/src/components/` (`DraftSheet`, `PreviewCard`, `PublicationSteps`, `Stamp`, `PlainText`), `mobile/src/api/queries/*`
- Test: next to each screen

**Interfaces:**
- Consumes: Task 1.
- Produces: the screens Черновики, Предпросмотр, Публикации, Работы, Файлы, Материалы, Журнал действий and Стенд of the Design, complete; shared `DraftSheet`, `PreviewCard`, `PublicationSteps`, `Stamp`, `PlainText` (line breaks kept, backticks as code, no markup injection) that take data through props; `saveFile(file)` (download with the header, share sheet); the hand-over of an attached work to the chat as a route parameter `submissionId`.

- [ ] **Step 1: Write the failing tests**: Review Focus 1 and 3 on the preview screen; `created: false` says the version is already published; `403` says the role has no right; a feedback draft shows no publication action; saving an edit makes a new version and an open preview of the old one is marked outdated; an upload over 64 KiB shows the server's sentence; each stand switch shows the server's state after the request; every list has its empty and error state.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** as in Task 1; on the simulator walk S5–S7 through the drafts tab (a draft made through the API), E2 and the reset; screenshots into `mobile/.tmp/shots/task-2/`.
- [ ] **Step 4: Commit** — `feat(mobile): drafts, publication flow, journal, submissions, files, materials, audit and stand`

### Task 3: The conversation, motion and the walk through the scenarios

**Files:**
- Create: `mobile/src/app/(app)/index.tsx`, `conversations.tsx`, `mobile/src/chat/` (transcript, reply, turn line, cards, composer, attachment), `mobile/src/motion/`
- Test: `mobile/src/chat/*-test.tsx`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: the «Чат» tab of the Design, complete, with the motion table and haptics; `mobile/README.md` with the run instructions.

- [ ] **Step 1: Write the failing tests**: a reply with trace steps renders the line of the turn with the Russian names and statuses; a `[n]` opens its source; a preview card confirms once on a double tap and shows «Опубликовано» with the record id; `409` shows the outdated message and no «Опубликовано»; Review Focus 2; an attached work is uploaded and its id is sent with the message; `offline: true` shows the note; `llm_unavailable` shows the banner and keeps the cards; a conflict question (two numbered requirements and «Какое считать действующим?») offers «Первое» and «Второе» as quick replies that send those words; with Reduce Motion the stagger and the stamp spring are replaced by a fade.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** as in Task 1; on the simulator, with the offline backend, walk S1, S2 (clarification, then «Анализ данных»), S3, S5, S6, S7 (confirm twice), S9 (the share sheet opens for the file), S10 (the work pasted as text), E3 (switch on, question, «второе»); screenshots of each step into `mobile/.tmp/shots/task-3/` in both colour schemes; Review Focus 4 and 5 checked by hand on the simulator.
- [ ] **Step 4: Commit** — `feat(mobile): conversation with the line of the turn, cards, attachments and motion`
