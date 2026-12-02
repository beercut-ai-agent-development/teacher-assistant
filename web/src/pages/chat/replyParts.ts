// Parts of a reply the transcript shows apart from the text.
import type { AgentReply, ReplyDraft } from '../../api/types'

/**
 * The drafts of the turn in order (S3: the plan, then the assignment). A reply without them
 * names one draft by `draft_id`, and the card reads it.
 */
export function replyDrafts(reply: AgentReply): readonly ReplyDraft[] {
  return reply.drafts ?? []
}

/**
 * The reply's text without the preview's body, when the text contains it word for word (the
 * preview card shows the body). Anything else leaves the text as the server returned it.
 */
export function withoutPreviewBody(text: string, body: string): string {
  const trimmed = body.trim()
  if (trimmed.length < 40) return text
  const lines = text.split('\n')
  const bodyLines = trimmed.split('\n')
  const start = lines.findIndex((line, at) =>
    line === bodyLines[0] && bodyLines.every((part, index) => lines[at + index] === part),
  )
  if (start === -1) return text
  const before = lines.slice(0, start)
  const after = lines.slice(start + bodyLines.length)
  while (before.at(-1)?.trim() === '') before.pop()
  if (before.at(-1)?.trim() === 'Текст:') before.pop()
  while (before.at(-1)?.trim() === '') before.pop()
  while (after[0]?.trim() === '') after.shift()
  return [before.join('\n'), after.join('\n')].filter(Boolean).join('\n\n')
}
