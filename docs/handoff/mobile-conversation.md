# Mobile Task 3 — the conversation

The step list is «Task 3» of `docs/superpowers/plans/2026-11-28-mobile-app.md`; its «Global Constraints»,
«Review Focus» and «Design» sections bind (navigation, the Чат and Composer rows, «The line of the turn»,
the motion table). Not started beyond test fixtures (`mobile/src/test/chat-fixtures.ts`). Port the logic and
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
