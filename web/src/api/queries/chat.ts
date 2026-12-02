// The conversation: the list of earlier conversations, their stored messages, one turn with the
// agent, and the source fragment a citation points to.
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from '../client'
import type { AgentReply, ChatRequest, ConversationsResponse, MessagesResponse, Preview, Section } from '../types'
import { auditKeys } from './audit'
import { draftKeys } from './drafts'
import { fileKeys } from './files'
import { publicationKeys } from './publications'
import { sessionKeys } from './session'

export const chatKeys = {
  all: ['conversations'] as const,
  list: ['conversations', 'list'] as const,
  messages: (id: string) => ['conversations', 'messages', id] as const,
  /** Replies of this browser session, kept whole (the stored history has their text only). */
  live: (id: string) => ['conversations', 'live', id] as const,
  source: (anchor: string) => ['sources', anchor] as const,
}

export function useConversations() {
  return useQuery({
    queryKey: chatKeys.list,
    queryFn: () => api.get<ConversationsResponse>('/api/conversations'),
  })
}

export function useConversationMessages(id: string | null) {
  return useQuery({
    queryKey: chatKeys.messages(id ?? ''),
    queryFn: () => api.get<MessagesResponse>(`/api/conversations/${encodeURIComponent(id ?? '')}/messages`),
    enabled: Boolean(id),
  })
}

/** One turn of this session: what the teacher sent and the whole reply the server returned. */
export interface LiveTurn {
  key: string
  text: string
  attachmentName: string | null
  reply: AgentReply
}

/**
 * The replies of this session for one conversation. `baseline` is how many stored messages came
 * before the first of them: the transcript shows those stored messages, then these turns whole.
 */
export interface LiveConversation {
  baseline: number
  turns: LiveTurn[]
}

/** Read-only view of the session's replies; they are written by `useSendMessage`. */
export function useLiveConversation(id: string | null) {
  return useQuery<LiveConversation>({
    queryKey: chatKeys.live(id ?? ''),
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

export interface SendMessage {
  /** The conversation to continue; null starts a new one. */
  conversationId: string | null
  text: string
  courseId?: string | null
  template: ChatRequest['presentation_template']
  /** The work attached to this message only. */
  submission: { id: string; name: string; size: number } | null
  /** Who sent it: a message that got no reply goes back into this teacher's composer. */
  teacherId: string
  /** Sent from the composer (its text goes back on failure); a quick reply is not. */
  isFromComposer: boolean
  /** The path the message was sent from: a new conversation opens only if the teacher is still there. */
  fromPath: string
}

export interface SendMessageOptions {
  /** The message got no reply (any error, a 401 included); runs even after the screen is gone. */
  onUnsent?: (message: SendMessage, error: Error) => void
  /** The reply is in the cache; runs even after the screen is gone. */
  onReply?: (reply: AgentReply, message: SendMessage) => void
  /** Whether the teacher who sent the message is still signed in: a late reply is dropped otherwise. */
  isCurrent?: (message: SendMessage) => boolean
}

/** Everything a turn may have changed: lists, the journal, the action log, files and the quota. */
export function refreshAfterTurn(queryClient: QueryClient, conversationId: string | null) {
  void queryClient.invalidateQueries({ queryKey: chatKeys.list })
  if (conversationId) void queryClient.invalidateQueries({ queryKey: chatKeys.messages(conversationId) })
  void queryClient.invalidateQueries({ queryKey: draftKeys.all })
  void queryClient.invalidateQueries({ queryKey: publicationKeys.all })
  void queryClient.invalidateQueries({ queryKey: auditKeys.all })
  void queryClient.invalidateQueries({ queryKey: fileKeys.all })
  void queryClient.invalidateQueries({ queryKey: sessionKeys.modelUsage })
  // A preview card reads its state from the server: a typed confirmation, an edit or a newer
  // preview may have settled it.
  void queryClient.invalidateQueries({ queryKey: publicationKeys.previews })
}

export const SEND_MESSAGE_KEY = ['chat', 'send'] as const

// Hold a very fast reply just long enough for the pending indicator to be readable.
const MIN_THINKING_MS = 850

let turnCounter = 0

/** `POST /api/chat`. The whole reply is kept for the session; the stored history is re-read. */
export function useSendMessage({ onUnsent, onReply, isCurrent = () => true }: SendMessageOptions = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: SEND_MESSAGE_KEY,
    mutationFn: async ({ conversationId, text, template, submission, courseId }: SendMessage) => {
      const started = performance.now()
      const body: ChatRequest = { conversation_id: conversationId, text, presentation_template: template }
      if (courseId) body.course_id = courseId
      if (submission) body.submission_id = submission.id
      const reply = await api.post<AgentReply>('/api/chat', body)
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const remaining = MIN_THINKING_MS - (performance.now() - started)
        if (remaining > 0) await new Promise(resolve => window.setTimeout(resolve, remaining))
      }
      return reply
    },
    onSuccess: (reply, message) => {
      // Signed out (or another teacher signed in) while the turn ran: the reply is not theirs.
      if (!isCurrent(message)) return
      const { conversationId, text, submission } = message
      const id = reply.conversation_id
      // The stored messages known before this turn; a new conversation has none.
      const stored =
        conversationId === null ? 0 : (queryClient.getQueryData<MessagesResponse>(chatKeys.messages(id))?.messages.length ?? 0)
      turnCounter += 1
      const turn: LiveTurn = { key: `${reply.request_id}-${turnCounter}`, text, attachmentName: submission?.name ?? null, reply }
      queryClient.setQueryData<LiveConversation>(chatKeys.live(id), previous =>
        previous ? { ...previous, turns: [...previous.turns, turn] } : { baseline: stored, turns: [turn] },
      )
      onReply?.(reply, message)
    },
    // Also after a 401 has signed the teacher out: the text goes back into their own draft,
    // which only they see after signing in again.
    onError: (error, message) => onUnsent?.(message, error),
    onSettled: (reply, _error, message) => {
      if (isCurrent(message)) refreshAfterTurn(queryClient, reply?.conversation_id ?? message.conversationId)
    },
  })
}

/** The section a citation points to: `GET /api/sources?anchor=…`. */
export function useSource(anchor: string | null) {
  return useQuery({
    queryKey: chatKeys.source(anchor ?? ''),
    queryFn: () => api.get<Section>(`/api/sources?anchor=${encodeURIComponent(anchor ?? '')}`),
    enabled: Boolean(anchor),
  })
}

/** `GET /api/previews/{id}`: what the server says of a preview now (pending, confirmed, cancelled, stale). */
export function usePreview(id: string) {
  return useQuery({
    queryKey: publicationKeys.preview(id),
    enabled: query => !query.state.data || query.state.data.status === 'pending',
    queryFn: () => api.get<Preview>(`/api/previews/${encodeURIComponent(id)}`),
  })
}
