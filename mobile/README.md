# Помощник преподавателя — мобильный клиент

React Native (Expo SDK 58) client of the teacher's assistant: the same HTTP API and the same mint
palette as the web client in `../web` (`web/src/themes/reload.css`; the phone's copy is
`src/theme/tokens.ts`, light and dark). It runs as a development build on the iOS Simulator; no Expo
Go, no EAS.

## Run

From the repository root, the backend in offline mode on port 8010 (no model key needed; the empty
key makes sure no request can reach the model):

```bash
LLM_OFFLINE=true GIGACHAT_API_KEY= STAND_NOW=2026-12-02T08:00:00+09:00 DB_PATH=mobile/.tmp/dev.db \
  uv run uvicorn app.api.main:create_app --factory --port 8010
```

`mobile/.tmp/` is ignored by git; any path outside the repository does as well. A new path is a fresh
demo set.

This command sets no access code: sign in with the field «Код доступа» left empty. To try the
code check, add `DEMO_ACCESS_CODE=kafedra-dev` (a test value) before `uv run`; the app then
needs that code.

In `mobile/` (Node 22.13+, Xcode 26.4+, CocoaPods; CocoaPods needs a UTF-8 locale):

```bash
npm install
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
npm run ios          # npx expo run:ios --device "iPhone 17 Pro": prebuild, build, install, Metro
# Another simulator, or two with the same name: its name or UDID (`xcrun simctl list devices`):
npx expo run:ios --device 1D725678-B9C5-45A7-84F1-7EA22384D37E
npm start            # later runs: Metro only, the installed build reloads JS
```

If a change does not reach the simulator, relaunch the app (`xcrun simctl terminate booted
dev.kafedra.mobile`, then open it again): it loads a fresh bundle from Metro and restores the session
from the keychain.

The app talks to `EXPO_PUBLIC_API_URL` (default `http://localhost:8010`). Sign in with
«Демо-преподаватель» or «Гость»; the access code only when the backend was started with
`DEMO_ACCESS_CODE`.

The scenarios of the walk (S1–S10, E3) run on this stand. E3 needs the switch «Требование PDF к
практике 4» on «Ещё → Стенд» and the question «В каком формате сдавать практику 4 по базам данных?»;
S10 picks a work from the simulator's Files: copy `app/demo/data/submissions/practice4-partial.sql`
into the folder the Files app shows as «На iPhone», a `File Provider Storage` directory under
`~/Library/Developer/CoreSimulator/Devices/<UDID>/data/Containers/Shared/AppGroup/`.

## Закрытая Android-бета на тестовых данных

Бета работает с локальным офлайн-стендом. Он использует синтетическое расписание, материалы
и работы. Для входа выберите «Демо-преподаватель». Если задан `DEMO_ACCESS_CODE`, введите его.

Запуск API из корня репозитория в PowerShell:

```powershell
$env:LLM_OFFLINE = 'true'
$env:STAND_NOW = '2026-12-02T08:00:00+09:00'
$env:DB_PATH = 'mobile/.tmp/beta.db'
uv run uvicorn app.api.main:create_app --factory --host 127.0.0.1 --port 8010
```

Для готового бета-APK подключите эмулятор или телефон по ADB. Из `mobile/`:

```powershell
adb reverse tcp:8010 tcp:8010
adb install -r .tmp/beta/kafedra-android-beta.apk
```

Для разработки с Metro также выполните `adb reverse tcp:8081 tcp:8081`, затем
`npx expo run:android --device`. На Windows для длинных путей нужен Ninja 1.12 или новее.

Для удалённого тестирования соберите APK с `EXPO_PUBLIC_API_URL` отдельного тестового HTTPS-сервера
и задайте на этом сервере `DEMO_ACCESS_CODE`.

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
| `src/app/` | routes: `sign-in`, tabs `(app)/` — `index` (Чат), `schedule` (Расписание), `submissions/` (Работы: `index`, `[id]`, `paste`), `more/` (Ещё: `publications/`, `files`, `materials/`, `audit`, `stand`); `drafts/` (`index`, `[id]`, `preview/[id]`) is a stack pushed over the tabs (from the chat's cards, a publication and «Ещё»), so «Назад» and the swipe return where it was opened |
| `src/components/` | components taking data through props: `ChatComposer`, `ChatReply`, `DocumentEditor`, `DraftSheet`, `PreviewCard`, `PublicationSteps`, `Stamp`, `PlainText`, `MarkdownText`, `CountingNumber`, `WorkspaceTile`; `chat/` (`AssistantOrb`, `TurnLine`, `ReplyText`, `cards`, `ChatPreviewCard`, `ChatSheet`), `draft/` (`DraftEditor`, `DraftPublication`, `Versions`), `stand/` (`StandSections`) |
| `src/api/` | `client.ts` (fetch + bearer token), `errors.ts` (ApiError, sentences), `types.ts`, `schema.d.ts` (generated), `queries/` (TanStack Query hooks and `queryKeys`), `query-client.ts` |
| `src/session/` | `SessionProvider`, `useSession()`; token in SecureStore; one 401 handler; `roles.ts` |
| `src/theme/` | `tokens.ts` (the mint palette light and dark, spacing, type), `useTheme()` |
| `src/navigation/` | the stacks' header and the navigation theme |
| `src/ui/` | primitives: `AppText`, `Button`, `Row`, `PaperSheet`, `Chip`, `SegmentedControl`, `ScreenHeader`, `StatusLine`, `Notice`, `Facts`, `TextField`, `DiscardEditNotice`, `LoadingView`, `EmptyView`, `ErrorView`, `PlannedView`; `useHeaderAction`, `usePullRefresh` |
| `src/lib/` | `format.ts` (stand-time dates), `labels.ts` (Russian names), `saveFile.ts` (download + share sheet), `pickWork.ts` (the document picker), `attachedWork.ts` (`submissionId` for the chat), `chatDraft.ts` (the composer's text per teacher and conversation), `replyParts.ts`, `quickReplies.ts`, `deadline.ts`, `anchors.ts`, `unsavedEdits.ts` |
| `src/test/` | Jest helpers (`stubServer`, the keychain and file-system doubles, `fixtures.ts` and `chat-fixtures.ts` with captured server answers) and the screen flows |
