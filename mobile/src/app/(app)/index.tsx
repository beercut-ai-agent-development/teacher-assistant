import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'

import { api, errorMessage, getAuthToken } from '@/api/client'
import { useMe, useSubmission } from '@/api/queries'
import type { AgentReply, ChatRequest, ConversationsResponse, MessagesResponse } from '@/api/types'
import { ChatReply } from '@/components/ChatReply'
import { readAttachedWork } from '@/lib/attachedWork'
import { quickReplies } from '@/lib/quickReplies'
import { useSession } from '@/session'
import { useTheme } from '@/theme'
import { AppText, Button, PaperSheet, TextField } from '@/ui'

const emptyThread = ''
const unsent = new Map<string, Map<string, string>>()
const lastThread = new Map<string, string>()
const messageKey = (id: string) => ['chat', 'messages', id] as const

export default function ChatScreen() {
  const theme = useTheme()
  const { teacher } = useSession()
  const owner = teacher?.id ?? ''
  const client = useQueryClient()
  const me = useMe()
  const attached = readAttachedWork(useLocalSearchParams())
  const work = useSubmission(attached ?? '')
  const [id, setId] = useState(() => lastThread.get(owner) ?? emptyThread)
  const activeId = useRef(id)
  const [text, setText] = useState(() => unsent.get(owner)?.get(id) ?? '')
  const [showThreads, setShowThreads] = useState(false)
  const [template, setTemplate] = useState<ChatRequest['presentation_template']>('sage')
  const [latest, setLatest] = useState<Record<string, { reply: AgentReply; index: number }>>({})
  const pending = useRef(new Set<string>())
  const [sending, setSending] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)

  const conversations = useQuery({
    queryKey: ['chat', 'conversations'],
    queryFn: () => api.get<ConversationsResponse>('/api/conversations'),
    enabled: showThreads,
  })
  const history = useQuery({
    queryKey: messageKey(id),
    queryFn: () => api.get<MessagesResponse>(`/api/conversations/${encodeURIComponent(id)}/messages`),
    enabled: Boolean(id),
  })

  function writeComposer(thread: string, value: string) {
    const drafts = unsent.get(owner) ?? new Map<string, string>()
    if (value) drafts.set(thread, value)
    else drafts.delete(thread)
    unsent.set(owner, drafts)
    if (activeId.current === thread) setText(value)
  }

  function selectThread(thread: string) {
    activeId.current = thread
    lastThread.set(owner, thread)
    setId(thread)
    setText(unsent.get(owner)?.get(thread) ?? '')
    setShowThreads(false)
  }

  async function send(value: string, fromComposer = true) {
    const question = value.trim()
    const thread = activeId.current
    if (!question || pending.current.has(thread)) return
    const token = getAuthToken()
    pending.current.add(thread)
    setSending([...pending.current])
    setErrors(previous => ({ ...previous, [thread]: '' }))

    try {
      const payload: ChatRequest = { text: question, presentation_template: template }
      if (thread) payload.conversation_id = thread
      if (fromComposer && attached) payload.submission_id = attached
      const reply = await api.post<AgentReply>('/api/chat', payload)
      if (getAuthToken() !== token) return

      const replyId = reply.conversation_id
      const key = messageKey(replyId)
      await client.cancelQueries({ queryKey: key })
      if (getAuthToken() !== token) return
      const previous = client.getQueryData<MessagesResponse>(key)?.messages ?? []
      const now = new Date().toISOString()
      client.setQueryData<MessagesResponse>(key, {
        messages: [...previous, { role: 'user', content: question, created_at: now },
          { role: 'assistant', content: reply.text, created_at: now }],
      })
      setLatest(items => ({ ...items, [replyId]: { reply, index: previous.length + 1 } }))
      if (fromComposer && unsent.get(owner)?.get(thread) === value) writeComposer(thread, '')
      if (activeId.current === thread) {
        if (!thread) selectThread(replyId)
        if (fromComposer && attached) router.setParams({ submissionId: '' })
        requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: true }))
      }
      for (const family of ['chat', 'drafts', 'previews', 'publications', 'audit', 'files', 'model']) {
        void client.invalidateQueries({ queryKey: [family] })
      }
    } catch (error) {
      if (getAuthToken() === token) setErrors(previous => ({ ...previous, [thread]: errorMessage(error) }))
    } finally {
      pending.current.delete(thread)
      setSending([...pending.current])
    }
  }

  const messages = history.data?.messages ?? []
  const recent = latest[id]
  const reply = recent?.reply
  const choices = reply ? quickReplies(reply, me.data?.courses ?? []) : []
  const isSending = sending.includes(id)

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm, padding: theme.space.md }}>
        <Button label="Новый диалог" variant="secondary" disabled={!id && isSending} onPress={() => selectThread(emptyThread)} />
        <Button label={showThreads ? 'Закрыть историю' : 'История диалогов'} variant="ghost" onPress={() => setShowThreads(value => !value)} />
      </View>
      <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: theme.space.md, paddingHorizontal: theme.space.md, paddingBottom: theme.space.md }}
        onContentSizeChange={() => { if (!showThreads) scroll.current?.scrollToEnd({ animated: false }) }}>
        {showThreads ? (
          <>
            {conversations.isPending && <AppText>Загружаю диалоги…</AppText>}
            {conversations.error && <Button label="Повторить загрузку диалогов" onPress={() => void conversations.refetch()} />}
            {conversations.data?.conversations.length === 0 && <AppText>Диалогов пока нет</AppText>}
            {conversations.data?.conversations.map(thread => (
              <Button key={thread.id} label={thread.title || 'Диалог'} variant="secondary" onPress={() => selectThread(thread.id)} />
            ))}
          </>
        ) : (
          <>
            {!id && !isSending && (
              <>
                <AppText>Спросите о занятиях или попросите подготовить материалы.</AppText>
                <Button label="Что у меня сегодня?" variant="secondary" onPress={() => void send('Что у меня сегодня?', false)} />
              </>
            )}
            {id && history.isPending && <AppText>Загружаю сообщения…</AppText>}
            {id && history.error && !history.data && <Button label="Повторить загрузку сообщений" onPress={() => void history.refetch()} />}
            {messages.map((message, index) => (
              <PaperSheet key={index}>
                <AppText variant="label">{message.role === 'user' ? 'Вы' : 'Помощник'}</AppText>
                <AppText selectable>{message.content}</AppText>
                {reply && recent.index === index && message.role === 'assistant' && message.content === reply.text && <ChatReply reply={reply} />}
              </PaperSheet>
            ))}
            {choices.map(choice => (
              <Button key={choice.text} label={choice.text} variant="secondary" disabled={isSending}
                onPress={() => void send(choice.text, false)} />
            ))}
            {isSending && <AppText accessibilityLiveRegion="polite">Составляю ответ…</AppText>}
          </>
        )}
      </ScrollView>
      {!showThreads && (
        <View style={{ gap: theme.space.sm, padding: theme.space.md, borderTopWidth: 1, borderTopColor: theme.colors.hairline }}>
          {attached && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
              <AppText>Прикреплена работа «{work.data?.name ?? attached}»</AppText>
              <Button label="Убрать" variant="ghost" onPress={() => router.setParams({ submissionId: '' })} />
            </View>
          )}
          <TextField label="Сообщение" value={text} onChangeText={value => writeComposer(id, value)}
            multiline maxHeight={110} maxLength={4000} placeholder="Что у меня сегодня?" />
          {errors[id] && <AppText accessibilityRole="alert">{errors[id]}</AppText>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
            <Button label={template === 'sage' ? 'Слайды · Sage' : 'Слайды · Midnight'} variant="ghost"
              onPress={() => setTemplate(value => value === 'sage' ? 'midnight' : 'sage')} />
            <Button label="Отправить" isLoading={isSending} disabled={!text.trim() || Boolean(id && history.isPending)}
              onPress={() => void send(text)} />
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}
