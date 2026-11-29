// Parts of a reply the transcript shows apart from the text.
import type { AgentReply, DraftKind } from '../../api/types'

/** A draft the turn saved or changed, as `AgentReply.drafts` lists them (S3: the plan, then the assignment). */
export interface ReplyDraft {
  id: string
  kind: DraftKind
  title: string
  version: number
}

/**
 * The drafts of the turn in order. `drafts` is new on the server and optional until the schema
 * is regenerated; without it the reply names one draft by `draft_id` and the card reads it.
 */
export function replyDrafts(reply: AgentReply): ReplyDraft[] {
  const drafts = (reply as AgentReply & { drafts?: ReplyDraft[] | null }).drafts
  return Array.isArray(drafts) ? drafts : []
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
