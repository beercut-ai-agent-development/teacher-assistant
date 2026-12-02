# Mobile Task 3 — the conversation

The step list is «Task 3» of `docs/superpowers/plans/2026-11-28-mobile-app.md`; its «Global Constraints»,
«Review Focus» and «Design» sections bind (navigation, the Чат and Composer rows, «The line of the turn»,
the motion table). Started by Aytal (the chat screen and composer), finished on `feat/mobile-finish` (see
«State» at the end). Port the logic and
the sentences of the web client's finished conversation (`web/src/pages/chat/`, `web/src/api/queries/chat.ts`,
`web/src/app/labels.ts` and their tests), not its markup.

## The reply of `POST /api/chat`

`status` (`ok` | `llm_unavailable` | `time_limit`), `text`, `trace[]` of `{tool, status, detail_code,
sources[]}`, `sources[]`, `draft_id`, `drafts[]` of `{id, kind, title, version}` (every draft the turn saved or
changed, in order — S3 gives a lesson plan and an assignment: one card per entry; the review's feedback draft
is shown by the review card, not twice), `preview`, `publication`, `offline`, `files[]`, `review` with
`criteria[]` where `points: null` means «нужна проверка преподавателя» and is never shown as zero. A trace
step `refused` / `needs_model` reads «нужна модель». The request: `{conversation_id, text,
presentation_template: "sage"|"midnight", submission_id}`.

## Rules settled on the web that hold for the phone

- A preview card reads its state from `GET /api/previews/{id}` when it appears and after every turn; a settled
  or superseded card never offers a button; while unknown, no button.
- When a reply carries `preview` and its text contains the preview's body verbatim (at least 40 characters, on
  its own lines), the text is shown without that body.
- With `offline: true`: one chip «Без модели» at the start of the line of the turn (accessible description
  «Ответ собран без языковой модели»), never a second sentence.
- Quick replies under the latest reply for the course clarification (trace step `needs_clarification` /
  `course_ambiguous`, the courses from `GET /api/me`) and for the format conflict (the server's fixed
  sentences; «Первое» / «Второе»); a quick reply sends exactly its text and leaves the composer's text and
  attachment alone.
- `submission_id` goes only with the message the work was attached to; «Проверить» on the submissions screen
  hands the work over through the route parameter `submissionId`.
- After every turn refresh conversations, the conversation's messages, drafts, previews, publications,
  audit, files and the model usage.
- A stored conversation shows what the server returns for it (text only).
- A failed background refresh never replaces a visible conversation; a reply arriving after the teacher left
  that conversation does not navigate them back; the double-send guard is per conversation.
- The composer's text survives a 401 → sign-in → return and a failed send (it lives outside the screen: a 401
  unmounts every signed-in screen), is cleared only after a successful send from the composer, per teacher.
- Motion (Reanimated only): the shimmer on «Составляю ответ…» only while a request runs; the turn line's
  nodes 60 ms apart once per reply; the stamp's spring with a success haptic; with Reduce Motion a short fade
  and nothing loops.

## The walk on the simulator

S1, S2, S3, S5, S6, S7, S9, S10, E3 with the offline backend on port 8010, both colour schemes, the largest
text size; E3 needs the stand's switch «Требование PDF к практике 4» and the question «В каком формате
сдавать практику 4 по базам данных?». Review Focus 4 (the composer above the keyboard on a long conversation)
and 5 (long texts never widen the screen) checked by hand.

## State (branch `feat/mobile-finish`, 2026-12-03)

Every rule above is met (commit 50021aa on Aytal's screen and composer, with fixes from the walk). Tests:
`mobile/src/test/flows/conversation-reply-test.tsx` (the reply), `conversation-flow-test.tsx` (the
conversation), `more-test.tsx` («Проверить»).

| Rule | Where | Test |
|---|---|---|
| The reply's shape (`trace`, `sources`, `drafts[]`, `preview`, `publication`, `offline`, `files`, `review`, `status`) | `api/queries/chat.ts`, `components/ChatReply.tsx`, `components/chat/` | reply: «the line of the turn», «cards», «keeps everything the turn did when it was cut short» |
| One card per draft; the review's draft only on the review card | `chat/cards.tsx`, `lib/replyParts.ts` | «S3: one card per draft of the turn…» |
| `points: null` reads «нужна проверка преподавателя» | `chat/cards.tsx` | «S10: the review shows each criterion…» |
| `refused` / `needs_model` read «нужна модель» | `chat/TurnLine.tsx`, `lib/labels.ts` | «names each step with its status…» |
| Preview card from `GET /api/previews/{id}`: no button while unknown, settled or outdated; confirm only by `POST …/confirm`; «Опубликовано» from server data | `chat/ChatPreviewCard.tsx`, `PreviewCard.tsx` | «the preview card» (among them 409, «cancelled», «confirmed elsewhere», a failed read) |
| The text without the preview's body | `lib/replyParts.ts` | «shows the reply without the body it publishes» |
| «Без модели», one chip with the accessible description | `chat/TurnLine.tsx` | «marks a turn answered without the model with one chip…» |
| Quick replies (course clarification, format conflict) send their text, leave the composer alone | `lib/quickReplies.ts`, `app/(app)/index.tsx` | «quick replies» |
| `submission_id` only with its message; «Проверить» hands it over as `submissionId` | `lib/attachedWork.ts`, `app/(app)/index.tsx` | «the attached work»; `more-test` ««Проверить» opens the chat…» |
| Refresh of everything after a turn | `api/queries/chat.ts` | «after a turn» |
| A stored conversation shows the server's text; the list and switching | `app/(app)/index.tsx` | «conversations» |
| A failed background refresh keeps the conversation; a late reply does not navigate back; one send at a time per conversation | `app/(app)/index.tsx` | «one message at a time», «the stored messages are read again, and a failed read…» |
| The composer's text survives a 401 and a failed send; cleared after a reply; per teacher | `lib/chatDraft.ts` | «the composer's text» |
| Motion: the shimmer only while a request runs; nodes 60 ms apart; the stamp's spring and haptic; Reduce Motion fades, nothing loops | `chat/AssistantOrb.tsx`, `chat/TurnLine.tsx`, `Stamp.tsx`; the haptic on a created publication in `PreviewCard.tsx` and `chat/cards.tsx` | «motion» |

The thinking orb is drawn with React Native's own radial gradients and Reanimated (no new native module);
with Reduce Motion it stands still.

Two departures from the plan's Design section (`docs/superpowers/plans/2026-11-28-mobile-app.md`, «The line
of the turn»), both deliberate:
- The line runs down, one step per row (`chat/TurnLine.tsx`), not as a horizontal rail that wraps. Each
  node carries the tool's name and its status in words («Материалы: нужно уточнение», «Черновик: нужна
  модель»); at the largest text size a row of such nodes would fit one or two to a line and wrap
  unpredictably, while a column keeps every step a full-width 44-point touch target in the order the
  server took them, with the rail between the marks.
- A node opens a sheet only when it has something the node does not already say: sources or a detail
  code. A step with neither is plain text (no button, no hint), since its sheet would repeat the node.

### The walk (iOS simulator «iPhone 18 Pro Max», offline backend on :8010)

S1 today's lessons; S2 the course question with quick replies, the CSV answer and a source's fragment; S3
two draft cards, the plan of 90 minutes; S5 the preview for ИС-21, 6 December 18:00, an empty journal; S6
cancel, an edit saved as v3, a stale confirm refused; S7 the stamp «Опубликовано», a second confirm «дубликат
не создан», one record in the journal; S9 the PPTX card and the share sheet; S10 the `.sql` picked from Files,
uploaded, attached by «Проверить», reviewed 3 of 10 with the criteria and «Отзыв остаётся черновиком»; E3 the
switch on, two sources and the question with «Первое» / «Второе» and «Без модели», the switch off again.
Both colour schemes and the largest text size: nothing wider than the screen (the schedule's day chips
scroll sideways by design). Review Focus 4: the composer stays above the keyboard on a conversation
taller than the screen (`S2-quick-replies-keyboard.png`); 5: long texts wrap. Screenshots: `.handoff/mobile-finish/shots/` (outside git).

The walk found and fixed: a list's spinner stuck after a background read (ec9309b), the chat's keyboard
offset (1f447ed), Expo Router's `initialRouteName` warning (a988980), every picked file failing to upload
(da9fcd5), the composer's placeholder clipped at the largest text size (d3a3cc4).
