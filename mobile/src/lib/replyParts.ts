// Parts of a reply the conversation shows apart from its text, and how they read. Ported from the
// web client (`web/src/pages/chat/replyParts.ts`, `citations.ts`, `review.ts`, `turnSteps.ts`,
// `templates.ts`): the same rules and the same words.
import type { AgentReply, ChatRequest, ReplyDraft, ReviewCriterion, SourceRef } from '@/api/types'
import { toolStatusLabel } from './labels'

/**
 * The drafts of the turn in order (S3: the plan, then the assignment). A reply without them names
 * one draft by `draft_id`, and the card reads it.
 */
export function replyDrafts(reply: Pick<AgentReply, 'drafts'>): readonly ReplyDraft[] {
  return reply.drafts ?? []
}

/**
 * The reply's text without the preview's body, when the text contains it word for word on its own
 * lines (the preview card shows the body). Anything else leaves the text as the server returned it.
 */
export function withoutPreviewBody(text: string, body: string): string {
  const trimmed = body.trim()
  if (trimmed.length < 40) return text
  const lines = text.split('\n')
  const bodyLines = trimmed.split('\n')
  const start = lines.findIndex((line, at) => line === bodyLines[0] && bodyLines.every((part, index) => lines[at + index] === part))
  if (start === -1) return text
  const before = lines.slice(0, start)
  const after = lines.slice(start + bodyLines.length)
  while (before.at(-1)?.trim() === '') before.pop()
  if (before.at(-1)?.trim() === 'Текст:') before.pop()
  while (before.at(-1)?.trim() === '') before.pop()
  while (after[0]?.trim() === '') after.shift()
  return [before.join('\n'), after.join('\n')].filter(Boolean).join('\n\n')
}

/**
 * The reply's text without its «Источники:» block when the block lists exactly the reply's sources,
 * in order and numbered from 1: the phone shows them as rows under the reply, each opening its
 * fragment, and the list is shown once. The paragraphs after the block (the server's sentence about
 * the model) stay. A block that lists anything else stays as the server wrote it. The web has no
 * rows and keeps the block in the text.
 */
export function withoutSourcesBlock(text: string, sources: readonly Pick<SourceRef, 'title'>[]): string {
  if (!sources.length) return text
  const block = ['Источники:', ...sources.map((source, index) => `[${index + 1}] ${source.title}`)].join('\n')
  const paragraphs = text.split('\n\n')
  const at = paragraphs.lastIndexOf(block)
  if (at === -1) return text
  return paragraphs.filter((_, index) => index !== at).join('\n\n')
}

export type CitationPart ={ kind: 'text'; text: string } | { kind: 'citation'; index: number; raw: string }

const CITATION = /\[(\d{1,3})\]/g

/**
 * Citations in a reply: `[n]` points to the n-th entry of the reply's `sources`. A number with no
 * such source stays plain text, so nothing links to a source the server did not return.
 */
export function splitCitations(text: string, sourceCount: number): CitationPart[] {
  const parts: CitationPart[] = []
  let last = 0
  for (const match of text.matchAll(CITATION)) {
    const n = Number(match[1])
    if (n < 1 || n > sourceCount) continue
    const at = match.index
    if (at > last) parts.push({ kind: 'text', text: text.slice(last, at) })
    parts.push({ kind: 'citation', index: n - 1, raw: match[0] })
    last = at + match[0].length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

/** What a criterion with no points from the server means: the teacher decides. Never zero. */
export const NEEDS_TEACHER = 'нужна проверка преподавателя'

export function criterionPoints(criterion: Pick<ReviewCriterion, 'points' | 'maximum'>): string {
  return criterion.points === null ? NEEDS_TEACHER : `${criterion.points} из ${criterion.maximum}`
}

export type PresentationTemplate = ChatRequest['presentation_template']

/** The presentation templates the server knows, by their Russian names. */
export const TEMPLATE_LABELS: Record<PresentationTemplate, string> = {
  sage: 'Светлый',
  midnight: 'Тёмный',
}

export type StepTone = 'done' | 'quiet' | 'question' | 'refused'

export interface StepLook {
  /** Russian status, shown under the tool's name, agreeing with it. */
  label: string
  /** Ionicons name of the status mark. */
  icon: 'checkmark-circle' | 'remove-circle' | 'help-circle' | 'close-circle'
  tone: StepTone
}

const MARKS: Record<string, Pick<StepLook, 'icon' | 'tone'>> = {
  ok: { icon: 'checkmark-circle', tone: 'done' },
  empty: { icon: 'remove-circle', tone: 'quiet' },
  needs_clarification: { icon: 'help-circle', tone: 'question' },
}

/**
 * How the line of the turn shows a step: a tick, a dash for «пусто», a question mark for a
 * clarification; a refusal, a failure and a status the client does not know take a cross, never
 * success.
 */
export function stepLook(tool: string, status: string, detailCode?: string | null): StepLook {
  const mark = MARKS[status] ?? { icon: 'close-circle' as const, tone: 'refused' as const }
  return { ...mark, label: toolStatusLabel(tool, status, detailCode) }
}
