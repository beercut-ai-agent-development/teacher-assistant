# Web Task 2 (conversation) — fix round 2, done by the Task 4 implementer as a separate commit

Source: the scoped re-review of 5028db3. All twenty items of round 1 are ADDRESSED and the safety rule holds
(the card replays the server's own stale check; the server still refuses a stale confirmation). Two small
regressions and minors; all ruled «fix». Tests first; one commit `fix(web): …` with explicit paths.

## Important

1. **The send guard blocks a send in another conversation.** The ref guard is page-wide, and `/c/A` → `/c/B`
   is the same page instance: while a reply in A is pending, a message written in B is silently dropped (no
   request, no feedback). Key the guard by conversation (the conversation id, or «new») and release it when
   that send settles; a double click in ONE conversation still sends once. Tests: both cases.
2. **The chip «Без модели» is clipped to «Бе…» at 390 px.** It sits in a row beside a filling line and
   shrinks. On a phone it stands above the line of the turn (or never shrinks). Screenshot at 390 px, both
   themes.

## Minor (ruled «fix»)

3. A failed quick reply does not say «Текст сообщения вернулся в поле ввода» (nothing was restored): its own
   sentence, and the quick-reply buttons stay so that the teacher can press again.
4. A preview card whose reads failed (the preview or the draft) says so with «Повторить», instead of staying
   on «Проверяю…».
5. Preview and draft reads of cards in a terminal state (`confirmed`, `cancelled`, `stale`) are not refetched
   after every turn.
6. The preview-body dedupe is bounded: the body is removed only when it is at least 40 characters and stands
   on its own lines (line breaks or the text's edges around it); a label line left dangling right before it
   («Текст:») goes with it; blank lines are collapsed only at the seam, not across the whole text. Tests: a
   short body, a body inside a longer line, the label line.
7. The desk panel's resize handle starts from the capped width (no dead zone when a larger width was saved).
8. The «focus the composer next» flag does not outlive the page (a send that settles after navigation away
   or sign-out must not steal focus later).
9. A draft card with an unknown `kind` shows a neutral word, never «undefined».
10. `needs_model` reads «нужна модель» only for the status `refused`.
11. Remove the leftover `void error`.

## Ruled «stays»

Scrolling to the start of the reply after a full remount at `/c/{id}`; the hidden label of a citation chip
read twice by some screen readers in browse mode; the status word «выполнена» for a repeated confirmation
(the server's `ok`).
