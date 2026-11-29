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
  if (!trimmed) return text
  const at = text.indexOf(trimmed)
  if (at === -1) return text
  return (text.slice(0, at) + text.slice(at + trimmed.length)).replace(/\n{3,}/g, '\n\n').trim()
}
