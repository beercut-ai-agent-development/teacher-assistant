# Mobile client — notes for agents

Expo SDK 58 (React Native 0.88, React 19.3), Expo Router in `src/app`, TypeScript strict. A
development build on the iOS Simulator only: no Expo Go, no EAS. Versions and API changes of
the stack: `../docs/research/06-react-native.md`; the plan: `../docs/superpowers/plans/2026-11-28-mobile-app.md`.

- Add native packages with `npx expo install <pkg>` only, then rebuild (`npm run ios`).
- `ios/` and `android/` are generated (Continuous Native Generation); configure through `app.json`.
- Colours, spacing, type: only from `src/theme/tokens.ts` through `useTheme()`. No colour literal elsewhere.
- Every request goes through `src/api/client.ts` (`api.get/post/patch/put/download`); error sentences
  come from `src/api/errors.ts`; a 401 is handled once, in `src/session/session.tsx`.
- Route files (`src/app/**`) hold screens only; tests live in `src/**/*-test.ts(x)` outside `src/app`.
- Before reporting: `npm run lint`, `npm run typecheck`, `npm test`, `npx expo-doctor`.
