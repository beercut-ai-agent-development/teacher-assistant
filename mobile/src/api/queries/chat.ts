// The conversation: the list of earlier conversations, their stored messages, one turn with the
// agent, and the source fragment a citation points to. The same rules as the web client's
// `web/src/api/queries/chat.ts`.
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { api, getAuthToken } from '../client'
import type { AgentReply, ChatRequest, ConversationsResponse, MessagesResponse, Preview, Section } from '../types'
import { auditKeys } from './audit'
import { draftKeys } from './drafts'
import { fileKeys } from './files'
import { publicationKeys } from './publications'
import { sessionKeys } from './session'

export const chatKeys = {
  all: ['chat'] as const,
  list: ['chat', 'conversations'] as const,
  messages: (id: string) => ['chat', 'messages', id] as const,
  /** Replies of this session, kept whole (the stored history has their text only). */
  live: (id: string) => ['chat', 'live', id] as const,
  /** Every conversation's `live`. */
  lives: ['chat', 'live'] as const,
  source: (anchor: string) => ['sources', anchor] as const,
  send: ['chat', 'send'] as const,
}

export function useConversations(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: chatKeys.list,
    queryFn: () => api.get<ConversationsResponse>('/api/conversations'),
    enabled: options.enabled ?? true,
  })
}

/** The stored messages of a conversation (text only); none for a new one. */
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
  /** The preview «Подготовить заново» prepared in place of the reply's own, the newest one. */
  preparedPreview?: Preview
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

/**
 * The preview card's replacement for a reply's preview, kept with its turn (not in the card), so the
 * card shows it again after the conversation is left and opened again.
 */
export function usePreparedPreview(conversationId: string, turnKey: string) {
  const queryClient = useQueryClient()
  const live = useLiveConversation(conversationId)
  const prepared = live.data?.turns.find(turn => turn.key === turnKey)?.preparedPreview ?? null
  const keep = (preview: Preview) => {
    queryClient.setQueryData<LiveConversation>(chatKeys.live(conversationId), previous =>
      previous && { ...previous, turns: previous.turns.map(turn => (turn.key === turnKey ? { ...turn, preparedPreview: preview } : turn)) },
    )
  }
  return { prepared, keep }
}

/** The work attached to one message: its id goes as `submission_id`, its name is shown on the message. */
export interface AttachedWork {
  id: string
  /** As the server names the work; null until it has been read. */
  name: string | null
}

export interface SendMessage {
  /** The conversation to continue; null starts a new one. */
  conversationId: string | null
  text: string
  courseId: string | null
  template: ChatRequest['presentation_template']
  /** The work attached to this message only. */
  submission: AttachedWork | null
  /** Sent from the composer; a quick reply and a suggestion tile are not. */
  isFromComposer: boolean
  /** The session the message was sent in: a reply that comes back after it ended is not shown. */
  token: string | null
  /**
   * How many stored messages the conversation showed when this was sent (0 for a new one). The
   * server stores the question as the turn starts, so a history read during the turn (the app
   * coming back to the front, the conversation opened again) already holds it: the transcript
   * shows this many stored messages, then this session's turns.
   */
  storedBefore: number
}

export interface SendMessageOptions {
  /** The reply is in the cache; runs even after the screen is gone. */
  onReply?: (reply: AgentReply, message: SendMessage) => void
}

/** Whether the message was sent in the session that is signed in now. */
export const isCurrentSession = (message: SendMessage) => message.token !== null && getAuthToken() === message.token

/** Everything a turn may have changed: lists, the journal, the action log, files and the quota. */
export function refreshAfterTurn(queryClient: QueryClient, conversationId: string | null) {
  void queryClient.invalidateQueries({ queryKey: chatKeys.list })
  if (conversationId) void queryClient.invalidateQueries({ queryKey: chatKeys.messages(conversationId) })
  void queryClient.invalidateQueries({ queryKey: draftKeys.all })
  void queryClient.invalidateQueries({ queryKey: publicationKeys.all })
  void queryClient.invalidateQueries({ queryKey: auditKeys.all })
  void queryClient.invalidateQueries({ queryKey: fileKeys.all })
  void queryClient.invalidateQueries({ queryKey: sessionKeys.modelUsage })
  // A preview card reads its state from the server: a confirmation, an edit or a newer preview may
  // have settled it.
  void queryClient.invalidateQueries({ queryKey: publicationKeys.previews })
}

let turnCounter = 0

/** The request body: only what the message has (a new conversation sends no id). */
export function chatRequest({ conversationId, text, template, courseId, submission }: SendMessage): ChatRequest {
  const body: ChatRequest = { text, presentation_template: template }
  if (conversationId) body.conversation_id = conversationId
  if (courseId) body.course_id = courseId
  if (submission) body.submission_id = submission.id
  return body
}

/**
 * `POST /api/chat`. The whole reply is kept for the session; the stored history and everything
 * else the turn may have changed are read again. The callbacks are the hook's own, so they run
 * even when the screen that sent the message is gone (a 401 unmounts it).
 */
export function useSendMessage({ onReply }: SendMessageOptions = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: chatKeys.send,
    mutationFn: (message: SendMessage) => api.post<AgentReply>('/api/chat', chatRequest(message)),
    onSuccess: (reply, message) => {
      // Signed out (or signed in again) while the turn ran: the reply is not this session's.
      if (!isCurrentSession(message)) return
      const id = reply.conversation_id
      turnCounter += 1
      const turn: LiveTurn = { key: `${reply.request_id}-${turnCounter}`, text: message.text, attachmentName: message.submission?.name ?? null, reply }
      queryClient.setQueryData<LiveConversation>(chatKeys.live(id), previous =>
        previous ? { ...previous, turns: [...previous.turns, turn] } : { baseline: message.storedBefore, turns: [turn] },
      )
      onReply?.(reply, message)
    },
    onSettled: (reply, _error, message) => {
      if (isCurrentSession(message)) refreshAfterTurn(queryClient, reply?.conversation_id ?? message.conversationId)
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
