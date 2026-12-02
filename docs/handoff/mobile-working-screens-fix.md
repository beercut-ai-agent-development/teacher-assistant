# Mobile Task 2 (working screens) — fix round 1, done by the Task 3 implementer as a separate commit

Source: the task review of 941ec3b and 15b5fcb. It confirmed the publication flow (built only from server
facts, double tap guarded by a ref, nothing shown as published without a record, a remount reads the
server's status), the data layer, the text rendering and the repository rules, and all ten foundation
findings but one detail. Seven Important points and minors; all ruled on. Tests first for every behaviour;
one commit `fix(mobile): …` with explicit paths, before your final checks.

## Important

1. **Cancelling a preview has no test.** Add: «Отменить» sends `POST /api/previews/{id}/cancel`, no stamp
   appears, the cancelled state is shown, and the way forward of item 4 works.
2. **The remounted preview screen has no test.** Open the preview route with the server answering
   `confirmed`, `cancelled` and `stale` → no «Подтвердить публикацию» in any of them; after a 409 the
   outdated message is still there once the background refetch has settled.
3. **Confirm is live before the draft's current version is known.** The preview screen starts the draft
   query only after the preview loads, so an outdated preview shows a live button until the server answers
   409. Hold the button (a quiet «Проверяю версию…» state) until the draft query has settled; if that query
   fails, say so and offer a retry rather than a confirm.
4. **A cancelled preview is a dead end on the card.** `PreviewCard` gets an action for the cancelled and the
   stale state — «Подготовить заново» — that creates a new preview of the draft's current version
   (`POST /api/drafts/{id}/preview`) and shows it: on the pushed screen by replacing the route, in a chat
   card through a callback prop. The same wording as the web («Подготовить публикацию» family — check the
   web's sentence and use it).
5. **«Сохранить» is hidden under the keyboard** in the draft editor (and check the material editor). The
   actions stay reachable with the keyboard open: a save bar that sticks above the keyboard, or an offset
   that includes the action row. Screenshot with the keyboard open, both editors.
6. **A `.sql` file may be greyed out in the picker** (an unregistered extension is a dynamic type on iOS;
   nobody has picked one yet). The picker also accepts generic data (`public.data` / `*/*`) and the server
   refuses what is not text. Verify on the simulator by putting the sample
   `app/demo/data/submissions/practice4-partial.sql` into the simulator's Files (allowed for this purpose)
   and picking it; say in the report what happened.
7. **The editor diffs against the live draft, not the version it opened.** If the draft changes elsewhere
   while the editor is open (the chat can do that now), an untouched field is compared with the new current
   value and the teacher's old value is sent as a «change», silently reverting the other edit. Pin the
   version the editor opened; when the draft's version has moved, do not save over it — tell the teacher
   that the draft changed and offer to open the current version (their unsaved text stays available to
   copy). Test it.

## Minor (ruled «fix»)

8. `DraftSheet`'s heading override (`fontSize: 21`) outgrows the screen title at the largest text size: use
   a token within the cap.
9. One selectable `Text` per sheet (a teacher can select and copy the whole body), and a long submission
   (64 KiB) is not thousands of Views.
10. The editor's «dirty» check does not depend on the deadline's string form (a server that returns the
    same instant written differently must not raise a false «восстановлена несохранённая правка»); test it.
11. Files: the one-at-a-time guard is a ref; a failure of the share sheet is not reported as «не скачан»;
    sharing unavailable says so; a download in flight during sign-out leaves nothing behind.
12. A rejected document picker promise is handled.
13. `CountingNumber`: check in the installed Reanimated 4 / `react-native-worklets` types whether `runOnJS`
    is deprecated in favour of `scheduleOnRN`; use what the installed version documents, and say which.
14. The answer of the material `PUT` is used for what the comment says, or the comment is corrected.
15. `claimEdits()` does not mutate module state during render.
16. Route files hold screens only (move `DocumentEditor` and the stand's sections out of `src/app`).
17. Tests: the third stand switch (`pdf_conflict`); the 64 KiB rule through pasted text; the `FormData`
    part's `uri`, `name` and `type`; a second file refused while one is downloading.
    - *Note (implementation, not part of the rule):* the part the phone can send is an expo-file-system
      `File` (see «State»), so the test checks what Expo's fetch actually encodes: the `name` field carries
      the picked name, the `file` part its file name in the cache and its bytes
      (`working-screens-fix-test.tsx`). The `type` is not checked: `File.type` is empty for a `.sql` on
      iOS and the server ignores the part's type.
18. The drafts filter row: chips are buttons, so the row is not a `tablist` (or make them real tabs with
    `accessibilityState`).
19. No double bottom inset inside tab screens.
20. One component for the «cancel editing?» confirmation used by both editors.

## Ruled «stays»

The 64 KiB rule shown as a counter with the server's sentence on refusal (no client-side refusal); the
back control as a chevron with its accessible name; the reading text's size cap.

- *Note (since review round 2, not part of the ruling):* a **picked file** over 64 KiB is now refused
  before it is read (`96362ab`, `mobile/src/api/queries/submissions.ts`; test `more-test.tsx`), with the
  server's own sentence «Работа больше 64 КБ.», so the phone never loads a large file into memory to
  send it. **Pasted text** stays the server's to decide, as ruled: the counter, and the server's
  sentence on refusal. Do not remove the picked-file refusal to match the ruling's wording.

## State (branch `feat/mobile-finish`, 2026-12-03)

All twenty are closed. Checked item by item in the code and the tests, not from commit messages; 7ccd9fb
is the wip commit that carried most of them. Tests are in `mobile/src/test/flows/` unless named otherwise.

| # | State | Where, and the test |
|---|---|---|
| 1 | done in 7ccd9fb | `preview-states-test` «cancelling a preview» |
| 2 | done in 7ccd9fb | `preview-states-test` «a preview the server has already settled» (confirmed, cancelled, stale; the 409 message after the refetch) |
| 3 | done in 7ccd9fb | «Проверяю версию…» and a retry: `preview-states-test` «the confirmation waits for the draft version» (two tests) |
| 4 | screen: 7ccd9fb; chat card: 50021aa | `PreviewCard` and `chat/ChatPreviewCard`; `preview-states-test`, `conversation-reply-test` ««Подготовить заново» on an outdated card…» |
| 5 | done in 7ccd9fb | «Сохранить» in the header of both editors: `draft-editor-test` «keeps «Сохранить» in the header…», `working-screens-fix-test` «materials»; screenshots with the keyboard open: `.handoff/mobile-finish/shots/keyboard-draft-editor.png`, `keyboard-material-editor.png` |
| 6 | picker `*/*` in 7ccd9fb; upload fixed in da9fcd5 | On the simulator the sample `.sql` was pickable (not greyed out), but every picked file failed with «Нет связи с сервером»: Expo's fetch, the global fetch since SDK 58, refuses React Native's `{uri, name, type}` part. It now goes as an expo-file-system `File` with the picked name as the `name` field (which the server prefers); the upload answered 201. `working-screens-fix-test` «the picker offers any file…» encodes the captured form with Expo's own encoder (5cbea36). A picked file over 64 KiB is refused before it is read, with the server's sentence (96362ab, `more-test` «a picked file over 64 KiB…») |
| 7 | done in 7ccd9fb | `draft-editor-test` «does not save over a draft that changed elsewhere…» |
| 8 | done in 7ccd9fb | `DraftSheet` uses `variant="heading"`; `ui/ui-test` «never lets a heading outgrow the screen title…» |
| 9 | done in 7ccd9fb | `PlainText` is one selectable `AppText`; a work is one selectable mono text with its line numbers joined (`more-test` «shows the text of a work with line numbers») |
| 10 | done in 7ccd9fb | `draft-editor-test` «a deadline written differently for the same instant is not a change» |
| 11 | done in 7ccd9fb | `working-screens-fix-test` «files» (second download refused, share-sheet failure, sharing unavailable) and «a download in flight during sign-out» |
| 12 | done in 7ccd9fb | `working-screens-fix-test` «says so when the picker itself fails» |
| 13 | done in 7ccd9fb | `CountingNumber` uses `scheduleOnRN` from `react-native-worklets` 0.13 (`runOnJS` is the deprecated name there) |
| 14 | done in 7ccd9fb | the comment of `usePutMaterial` now says the answer is not needed and why |
| 15 | done in 7ccd9fb | `claimEdits()` is called in the session's restore and sign-in, not in a render |
| 16 | done in 7ccd9fb | `components/DocumentEditor.tsx`, `components/stand/StandSections.tsx` |
| 17 | done in 7ccd9fb; the `FormData` test rewritten in da9fcd5 and made to encode what is sent in 5cbea36 (see the note under item 17) | `working-screens-fix-test` (pdf_conflict, 64 KiB pasted, the parts, the second download) |
| 18 | done in 7ccd9fb | the drafts filter row is plain `Chip` buttons, no `tablist` |
| 19 | done in 7ccd9fb | no safe-area insets in tab screens (the header and the modal sheet only) |
| 20 | done in 7ccd9fb | `ui/DiscardEditNotice.tsx`, used by `DocumentEditor` and `DraftEditor` |
