# Expo / React Native reference, verified 2026-11-28

| package | version to install |
|---|---|
| `expo` | `^58.0.x` (npm latest 58.1.0). Always use `npx expo install <pkg>`: SDK 58 pins versions that are older than npm latest. |
| `react-native` / `react` | 0.88.1 / 19.3.0 (bundled versions) |
| `expo-router` | `~58.0.33` (the major follows the SDK) |
| `react-native-reanimated` + `react-native-worklets` | 4.7.1 + 0.13.0 (SDK pins; npm latest is 4.8.0 + 0.14.0) |
| `react-native-keyboard-controller` / `@shopify/flash-list` | 1.22.7 (SDK pin; npm 1.24.0) / `~2.3.2` |
| `@tanstack/react-query` | 5.108.4 (v5) |
| `expo-secure-store`, `expo-document-picker`, `expo-file-system`, `expo-sharing`, `expo-font`, `expo-haptics`, `expo-status-bar`, `expo-network` | all `~58.x` |
| `@expo-google-fonts/golos-text`, `literata`, `jetbrains-mono` | 0.4.2, 0.4.3, 0.4.1 |
| `jest-expo` / `@testing-library/react-native` | `~58.0.16` (needs Jest 30) / 14.1.0 (peer `test-renderer ^1.0.0`) |

SDK pins come from https://unpkg.com/expo@58.1.0/bundledNativeModules.json. The other versions come from registry.npmjs.org (dist-tags.latest).

## 1. SDK, create command, deprecations
- Expo SDK 58 is current, released 2026-10-15. It uses React Native 0.88, React 19.3.0, Node `22.13+` (or `24.3+`, or `26+`; odd majors are unsupported) and Xcode `26.4+`.
  - https://docs.expo.dev/versions/latest/ and https://expo.dev/changelog/sdk-58
- The New Architecture is the only option. SDK 55 removed the legacy architecture and `newArchEnabled` is ignored from SDK 55 on. Delete that key from the config.
  - https://docs.expo.dev/guides/new-architecture/
- Create command: `npx create-expo-app@latest my-app`. The `default` template already has TypeScript and Expo Router. Other templates are `blank`, `blank-typescript`, `tabs` and `bare-minimum`.
  - https://docs.expo.dev/more/create-expo/
  - The SDK 58 post says plain `create-expo-app` created SDK 57 projects until the new Expo Go shipped. For SDK 58 use `npx create-expo-app@latest my-app --template default@sdk-58`.
  - Not verified: whether `@latest` now resolves to SDK 58. After creating the app, check that `expo` in `package.json` is `~58`. If it is not, run `npx expo install expo@^58.0.0 --fix`.
- Things a 2025-era tutorial gets wrong:
  - `SafeAreaView` from `react-native` is deprecated. Use `react-native-safe-area-context` (https://reactnative.dev/docs/safeareaview).
  - `expo-file-system`: the old `readAsStringAsync`-style methods now throw on the main import. They live at `expo-file-system/legacy`. The new API is `File`, `Directory` and `Paths`. `File.write()` is async in SDK 58 and `writeSync()` is the sync form. `File.md5` is deprecated in favour of `digest()`.
  - SDK 58 removed `InteractionManager`, the `Modal` `animated` prop and some `StatusBar` props. `ImageBackground` is deprecated. Deep imports from `react-native/Libraries/*` are now type errors.
  - `expo-av`: not verified as removed. npm shows 16.0.8 from 2025-12 with no deprecation flag, and the docs page for `expo-audio` does not mention it. Do not use it. For audio use `expo-audio`. `expo-video` was not verified.
  - Expo apps are edge-to-edge on Android (https://docs.expo.dev/guides/keyboard-handling/).
  - `.env.staging` and `.env.test` files are no longer loaded in SDK 58.
  - Android release builds enable R8 by default.

## 2. Expo Router (v58, matches the SDK)
- Layout with a signed-out screen and signed-in tabs:
```
src/app/_layout.tsx        // root Stack with guards
src/app/sign-in.tsx
src/app/(app)/_layout.tsx  // <Tabs/>
src/app/(app)/index.tsx    // chat; also schedule.tsx, drafts/index.tsx, drafts/[id].tsx
```
- The recommended auth guard is `Stack.Protected` with a `guard` prop (https://docs.expo.dev/router/advanced/authentication/). When the guard is false the screen is unreachable and the router redirects to the anchor or first available route.
```tsx
<Stack>
  <Stack.Protected guard={!!session}><Stack.Screen name="(app)" /></Stack.Protected>
  <Stack.Protected guard={!session}><Stack.Screen name="sign-in" /></Stack.Protected>
</Stack>
```
- Keep the splash screen up until the token has been read from SecureStore.
- Typed routes are not on by default. Set `"experiments": {"typedRoutes": true}` in app config. The CLI writes `expo-env.d.ts`, which is gitignored. In CI run `npx expo customize tsconfig.json` (https://docs.expo.dev/router/reference/typed-routes/).
- SDK 58 reworked the router core. `withLayoutContext` is deprecated in favour of `integrateWithRouter`. Imports from `expo-router/react-navigation` are covered by the SDK 57 to 58 migration guide.
- `web.output` defaults to `"server"`. This does not matter for an iOS-only app.

## 3. Simulator without EAS
- Use a development build: `npx expo run:ios`. It runs `prebuild` if `ios/` is missing, builds with Xcode, installs on the simulator and starts Metro. Then use `npx expo start` and press `i` (https://docs.expo.dev/guides/local-app-development/).
- Expo Go is not needed. The SDK 58 post says the store Expo Go for SDK 58 was "within a few weeks" from 2026-10-15. Not verified whether it has shipped.
- Libraries in the plan:
  - Per their docs pages, `reanimated`, `secure-store`, `document-picker`, `sharing` and `symbols` are included in Expo Go.
  - `react-native-keyboard-controller` conflicts across sources. Its SDK page says it is in Expo Go, while the keyboard-handling guide says it needs a development build. Treat it as needing a dev build.
  - `expo-font` with the config plugin needs a build.
  - A development build covers everything, so use it.
- First build time: not verified, because the docs give no number. CocoaPods installs run automatically as part of the build. Later JS changes reload through Metro without recompiling.
- Cleartext http to the Mac's localhost:
  - ATS blocks http by default. https://reactnative.dev/docs/network says to add an exception in Info.plist.
  - Not verified: whether `NSAllowsLocalNetworking` covers `localhost` or `127.0.0.1`. The Apple page text was unavailable.
  - The safe route is to set it and test the first request on the simulator:
```json
{"expo":{"ios":{"infoPlist":{"NSAppTransportSecurity":{"NSAllowsLocalNetworking":true}}}}}
```
  - If that request is blocked, add `NSExceptionDomains` for `localhost` with `NSExceptionAllowsInsecureHTTPLoads` set to true. Re-run `npx expo prebuild` or `run:ios` after changing config.
- The API base URL goes in `.env` as `EXPO_PUBLIC_API_URL=http://localhost:8000`, read as `process.env.EXPO_PUBLIC_API_URL`. Use dot access only, because destructuring is not inlined. Reload the app after a change. The value ends up in the bundle in plain text, so never put secrets there (https://docs.expo.dev/guides/environment-variables/).

## 4. Animation
- Install with `npx expo install react-native-reanimated react-native-worklets`. Both packages are required and worklets is separate.
  - https://docs.expo.dev/versions/latest/sdk/reanimated/ and https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/getting-started/
- In Expo the Babel plugin is configured automatically by `babel-preset-expo`. For bare React Native the plugin is `'react-native-worklets/plugin'`, listed last. Reanimated 4 needs the New Architecture. Reanimated is included in Expo Go.
- Moti: latest is 0.30.0 from 2025-01-29, with peer `react-native-reanimated: *`. In the Moti GitHub repo, the Reanimated 4 upgrade pull request (#389) was still open and updated 2026-05-07, so compatibility is not confirmed.
  - https://github.com/nandorojo/moti/issues?q=reanimated+4
  - Answer: no, do not rely on it. Use Reanimated directly.
- Layout animations:
  - Entering and exiting presets include `FadeIn`, `FadeOut`, `SlideInDown`, `SlideOutDown`, `ZoomIn` and the `FadeInDown` family. Attach with `entering=`, `exiting=` and `layout=`.
  - `LinearTransition` is not verified on the page I fetched.
  - https://docs.swmansion.com/react-native-reanimated/docs/layout-animations/entering-exiting-animations/
- Reduce Motion: `useReducedMotion()` returns a boolean, read synchronously at app start, and does not re-render when the setting changes. Animations take a `.reduceMotion(ReduceMotion.…)` modifier.
  - Only `ReduceMotion.Never` appeared in the docs examples. `System` and `Always` are not verified there. Checked in Reanimated 4.7.1's types (mobile Task 2): `ReduceMotion` has `System = "system"`, `Always`, `Never`; the app uses `useReducedMotion()` to choose a plain fade.
  - https://docs.swmansion.com/react-native-reanimated/docs/device/useReducedMotion/

## 5. Chat composer and keyboard
- The Expo guide says the built-in `KeyboardAvoidingView` is enough for simple screens (`behavior="padding"`). It recommends `react-native-keyboard-controller` for custom animation. On Android, edge-to-edge means the window does not resize for the keyboard, so `behavior` is required (https://docs.expo.dev/guides/keyboard-handling/).
- The library's chat guide recommends `KeyboardChatScrollView` (message list), `KeyboardStickyView` (composer) and `KeyboardGestureArea` (swipe to dismiss), and says to skip `KeyboardAvoidingView` in chats.
  - https://kirillzyusko.github.io/react-native-keyboard-controller/docs/guides/building-chat-app
  - The guide's pattern wraps the app in `<SafeAreaProvider><KeyboardProvider>`. The list uses `renderScrollComponent` with `inverted`.
- `KeyboardAwareScrollView` is the form component. The SDK pin is 1.22.7, so install with `npx expo install react-native-keyboard-controller`. It requires Reanimated.
- Installed in mobile Task 2 (`react-native-keyboard-controller` 1.22.7, `KeyboardProvider` at the root): `KeyboardAwareScrollView` with `bottomOffset` and `keyboardDismissMode="interactive"` keeps the draft editor's focused field and its buttons above the keyboard on the simulator. Its Jest mock is `react-native-keyboard-controller/jest`.
- Verdict: for a chat, use keyboard-controller with `KeyboardStickyView`. `KeyboardChatScrollView` is in the guide, but I did not check that it exists in the pinned 1.22.7. Check it after install, and otherwise fall back to `KeyboardAvoidingView`.

## 6. Lists
- FlashList is v2 (2.3.3 on npm, SDK pin `~2.3.2`).
  - It requires the New Architecture.
  - `estimatedItemSize` and the other size estimates are removed.
  - `maintainVisibleContentPosition` is on by default.
  - `masonry` is now a prop and `MasonryFlashList` is deprecated.
  - The ref type is `FlashListRef`. `onBlankArea` is removed.
  - https://shopify.github.io/flash-list/docs/v2-migration
- Not verified: `inverted` behaviour in v2. The migration page does not mention it. The chat guide above shows FlatList, FlashList or LegendList via `renderScrollComponent`.
- For about 100 rows plain `FlatList` is fine, and it is the safest choice for an inverted chat. Use `RefreshControl` with the `refreshing` and `onRefresh` props for pull-to-refresh.

## 7. TanStack Query
- Version is v5 (5.108.4). Its peer dependency is `react ^18 || ^19`.
- Wiring for React Native (https://tanstack.com/query/latest/docs/framework/react/react-native):
  - `onlineManager` needs a network listener. Use NetInfo (`@react-native-community/netinfo` 12.0.1, `isConnected` passed to `setOnline`) or `expo-network`. With `expo-network`, also read the current state once at startup and return the unsubscribe function.
  - `focusManager`: subscribe to `AppState` "change" and call `focusManager.setFocused(status === 'active')`, guarded by `Platform.OS !== 'web'`.
  - The docs also show `useRefreshOnFocus`, which uses `useFocusEffect` and `queryClient.refetchQueries`, and a `useIsFocused` pattern passed as `subscribed` to pause queries on hidden screens.

## 8. Storage
- `expo-secure-store` (`~58.0.3`):
  - Async calls are `setItemAsync`, `getItemAsync` and `deleteItemAsync`. `getItemAsync` returns `null` when the key is missing. Sync `setItem` and `getItem` exist but block the JS thread.
  - There is no stated size limit, and some older iOS versions reportedly reject values over 2048 bytes.
  - It is included in Expo Go. `keychainAccessible` defaults to `WHEN_UNLOCKED`.
  - https://docs.expo.dev/versions/latest/sdk/securestore/
- Non-secret preferences: `@react-native-async-storage/async-storage`. The SDK pin is 2.2.0 (npm latest 3.1.1), so use `npx expo install`. It is the simplest option and I treat it as safe in a dev build.
  - Not verified: whether AsyncStorage works in Expo Go.
  - `react-native-mmkv` 4.3.2 is a native module, so a custom dev build is required. Not verified in detail.
  - `expo-sqlite/kv-store` is not verified for SDK 58. `expo-sqlite` itself is `~58.0.18`, and SDK 58 removed its libSQL support.

## 9. Files
- `expo-document-picker`:
  - `getDocumentAsync({type?, multiple?, copyToCacheDirectory = true})` returns `{canceled:false, assets:[{uri, name, size?, mimeType?, lastModified}]}`. When cancelled it returns `{canceled:true, assets:null}`.
  - https://docs.expo.dev/versions/latest/sdk/document-picker/
- Upload with `fetch` and `FormData`: the `{uri, name, type}` object form is still the React Native convention. Not verified in the docs I fetched. Do not set `Content-Type` yourself, and test the first upload against the backend.
  - Verified on the simulator (28–29.11.2026, mobile Task 2): `getDocumentAsync({type: ['text/plain', 'application/sql', …], copyToCacheDirectory: true})` opens the Files picker («Недавние», «Обзор → На iPhone»), files of other types are shown greyed out, cancel returns `{canceled: true}`. `form.append('file', {uri, name, type})` with `fetch` and no `Content-Type` reaches the backend as a multipart part (Jest checks the shape; on the device a picked `.sql` was not driven because the simulator's Files held no text file, see the Task 2 report).
- Download with an Authorization header (https://docs.expo.dev/versions/latest/sdk/filesystem/):
```ts
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
const task = File.createDownloadTask(url, new File(Paths.cache, name),
  { headers: { Authorization: `Bearer ${token}` } });
const file = await task.downloadAsync();          // File | null
if (file && await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType });
```
  - `createDownloadTask(url, destination, { headers, onProgress })` is documented with `headers`.
  - Settled on the simulator (mobile Task 2): the app downloads with `fetch` (bearer header, through `src/api/client.ts` so a 401 is handled in one place), `await response.arrayBuffer()`, `new File(new Directory(Paths.cache, 'downloads'), name)`, `file.create({overwrite: true})`, `await file.write(bytes)`. A 23 KB `.pptx` arrived intact and `Sharing.shareAsync(file.uri, {mimeType, UTI: 'org.openxmlformats.presentationml.presentation'})` opened the share sheet with the slide thumbnail, «Сохранить в Файлах» saved it. `File.createDownloadTask` was not needed and was not exercised.
  - `File.downloadFileAsync(url, destination)` is documented only without `headers`. The `DownloadOptions` table shows the type as `undefined`, which looks like a docs error. Not verified that it accepts headers.
  - Also available: `file.exists` (a property), `await file.text()`, `await file.bytes()`.
  - `shareAsync(url, {mimeType, dialogTitle, UTI, anchor})`. On iPad `anchor` sets the popover position, and `dialogTitle` is Android and web only. `expo-sharing` is included in Expo Go (https://docs.expo.dev/versions/latest/sdk/sharing/).

## 10. Fonts
- The docs recommend the `expo-font` config plugin (fonts embedded at build time, then run `prebuild`). `useFonts` is for when you cannot use the plugin. The `useFonts` pattern holds the splash with `preventAutoHideAsync` and then `hideAsync` (https://docs.expo.dev/versions/latest/sdk/font/).
- The three `@expo-google-fonts` packages exist (checked on registry.npmjs.org and unpkg):
  - `golos-text` 0.4.2 exports `GolosText_400Regular`, `500Medium`, `600SemiBold`, `700Bold`, `800ExtraBold`, `900Black`.
  - `literata` 0.4.3 exports weights 200 to 900 plus `_Italic` for each, for example `Literata_400Regular` and `Literata_400Regular_Italic`.
  - `jetbrains-mono` 0.4.1 exports weights 100 to 800 plus `_Italic`, for example `JetBrainsMono_400Regular`.
- Cyrillic coverage, from Google Fonts METADATA.pb:
  - Golos Text lists the `cyrillic` and `cyrillic-ext` subsets.
  - Literata lists `cyrillic` and `cyrillic-ext`.
  - JetBrains Mono lists `cyrillic` and `cyrillic-ext`.
  - https://github.com/google/fonts/tree/main/ofl

## 11. Theming, status bar, safe areas, haptics
- `useColorScheme` comes from `react-native`.
- App config `userInterfaceStyle` defaults to `light`, so set `"automatic"`. On Android it also needs `expo-system-ui`. Set it at the top level of `expo` (https://docs.expo.dev/versions/latest/config/app/).
- Use `<StatusBar style="auto" />` from `expo-status-bar`.
- Safe areas: `react-native-safe-area-context` `~5.11.1` with `SafeAreaProvider`, `useSafeAreaInsets()` and its own `SafeAreaView`. SDK 58 says you may need `SafeAreaView` in more places, for example inside a ScrollView, for iPhone Duo.
- `expo-haptics` is `~58.0.8`. I did not fetch its API page. Used in mobile Task 2 as `Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)` after a created publication (simulator has no haptics; called without error).

## 12. Icons and SVG
- `@expo/vector-icons` 15.1.1 (latest on npm 2026-02-23). SDK pin `^15.0.2`. Maintained status beyond that was not checked.
- `expo-symbols` `~58.0.5` is included in Expo Go. It runs on iOS and tvOS via SF Symbols, and on Android and web via Material Symbols. A plain string name renders on iOS only unless you pass a `fallback`, or a `{ios, android, web}` object (https://docs.expo.dev/versions/latest/sdk/symbols/). In SDK 58 `expo-symbols` is an optional peer of `expo-router`.
- `react-native-svg` has SDK pin 15.16.0 (npm 15.16.1). Its Expo Go status was not fetched.
- A simple vertical line with dots: Views are enough. Animate a `scaleY` or `height` shared value with Reanimated and place the dots with absolute positioning. Use SVG only for curves.

## 13. Testing and checks
- Install `npx expo install jest-expo jest @types/jest --dev`. In SDK 58, `jest-expo` requires Jest 30. Add `"jest": {"preset": "jest-expo"}`. The preset recognizes files ending in `-test.ts(x)`. Optionally add the documented `transformIgnorePatterns`.
  - https://docs.expo.dev/develop/unit-testing/
- `@testing-library/react-native` is v14 (14.1.0). Peers are `react >=19`, `react-native >=0.78`, `test-renderer ^1.0.0`, and `jest >=29` (optional). The docs say to remove `react-test-renderer`, which does not support React 19. Jest matchers are added automatically on import.
  - https://oss.callstack.com/react-native-testing-library/docs/start/quick-start
  - Not verified: whether `render` is async in v14.
- Mocking `fetch`: not covered in the Expo docs. Use `jest.spyOn(globalThis, 'fetch')` or `global.fetch = jest.fn()`.
- Lint: `npx expo lint` creates a flat `eslint.config.js` with `require('eslint-config-expo/flat')`. `eslint-config-expo` is 58.0.4. The doc's snippet uses `globals` without importing it, so import it yourself (https://docs.expo.dev/guides/using-eslint/).
- Type-check with `npx tsc --noEmit`. TypeScript's latest on npm is 7.0.2. The SDK does not pin it and I did not check which version the template installs, so keep the template's version.
- `npx expo-doctor` and `npx expo install --fix` are documented in the upgrade guide. `npx expo install --check` was not confirmed in any docs page I fetched, only that `expo install` selects compatible versions. Run it once and look at the output.

## 14. Markdown
- `react-native-markdown-display` 7.0.2 was last released 2023-12-11, so treat it as unmaintained.
- `@ronradtke/react-native-markdown-display` 9.0.3 (2026-06-29) is a fork with JS-only dependencies. Not verified: that it works with RN 0.88.
- `react-native-enriched-markdown` 1.2.0 (2026-11-12, MIT, peers `react`, `react-native` and `katex`) is a native module with `EnrichedMarkdownText`. Its Expo Go status was not stated, so it needs a dev build, and its maturity is not verified.
- Recommendation: for simple formatting, such as bold, bullets and links, render by hand. If you need real Markdown, try the fork first and test it on the simulator.

## 15. First-build risks (SDK 58 notes: https://expo.dev/changelog/sdk-58)
- Xcode 26.4 or newer is the stated minimum. Xcode 27 is only needed for some optional features, such as Device Hub and App Intents.
- Prebuild now generates `SceneDelegate.swift` (iOS scene lifecycle). Do not hand-edit `AppDelegate.swift`.
- Node must be 22.13 or newer.
- Check that the pinned Reanimated 4.7.1 and worklets 0.13.0 are not overridden by npm latest (4.8.0 and 0.14.0). Always use `expo install`.
- SDK 58 sets `NODE_ENV` from the command, so `NODE_ENV=test npx expo start` loads `.env.development`.
- After adding a native package or changing a plugin, re-run `npx expo run:ios`. `prebuild --clean` regenerates `ios/`.
- Not verified: the SDK 58 upgrade page lists no known issues. Not verified: build times, and compatibility with the newest Xcode patch releases.
