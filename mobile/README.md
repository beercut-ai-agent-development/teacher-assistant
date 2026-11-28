# Помощник преподавателя — мобильный клиент

React Native (Expo SDK 58) client of the teacher's assistant: the same HTTP API and the same look
(theme «Кафедра») as the web client in `../web`. It runs as a development build on the iOS
Simulator; no Expo Go, no EAS.

## Run

From the repository root, the backend in offline mode on port 8010 (no model key needed; the
access code is a test value for the demo sign-in):

```bash
LLM_OFFLINE=true STAND_NOW=2026-12-02T08:00:00+09:00 DB_PATH=mobile/.tmp/dev.db \
  DEMO_ACCESS_CODE=kafedra-dev \
  uv run uvicorn app.api.main:create_app --factory --port 8010
```

In `mobile/` (Node 22.13+, Xcode 26.4+, CocoaPods; CocoaPods needs a UTF-8 locale):

```bash
npm install
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
npm run ios          # npx expo run:ios --device "iPhone 17 Pro": prebuild, build, install, Metro
npm start            # later runs: Metro only, the installed build reloads JS
```

The app talks to `EXPO_PUBLIC_API_URL` (default `http://localhost:8010`). Sign in with
«Демо-преподаватель» or «Гость» and the access code the backend was started with (leave it empty
when the backend has no `DEMO_ACCESS_CODE`).

## Checks

```bash
npm run lint
npm run typecheck
npm test
npx expo-doctor
npm run api:types    # regenerate src/api/schema.d.ts from the backend on :8010
```

## Layout

| Path | What |
|---|---|
| `src/app/` | routes: `sign-in`, tabs `(app)/` — `index` (Чат), `schedule`, `drafts/`, `more/` |
| `src/api/` | `client.ts` (fetch + bearer token), `errors.ts` (ApiError, sentences), `types.ts`, `schema.d.ts` (generated), `queries/` (TanStack Query hooks and `queryKeys`), `query-client.ts` |
| `src/session/` | `SessionProvider`, `useSession()`; token in SecureStore; one 401 handler |
| `src/theme/` | `tokens.ts` (colours, spacing, type), `useTheme()` |
| `src/ui/` | primitives: `AppText`, `Button`, `Row`, `PaperSheet`, `Chip`, `SegmentedControl`, `ScreenHeader`, `StatusLine`, `LoadingView`, `EmptyView`, `ErrorView`, `PlannedView` |
| `src/lib/` | `format.ts` (stand-time dates), `labels.ts` (`TOOL_LABELS` and other Russian names) |
| `src/test/` | Jest helpers (`stubServer`, the keychain double) and the screen flows |
