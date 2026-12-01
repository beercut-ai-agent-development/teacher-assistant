import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { useRef, useState, type ComponentRef } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View, useWindowDimensions } from 'react-native'

import { api, errorMessage, getAuthToken } from '@/api/client'
import { useMe, useSubmission } from '@/api/queries'
import type { AgentReply, ChatRequest, ConversationsResponse, MessagesResponse } from '@/api/types'
import { ChatComposer, ChatIcon } from '@/components/ChatComposer'
import { PlainText } from '@/components'
import { ChatReply } from '@/components/ChatReply'
import { WorkspaceTile } from '@/components/WorkspaceTile'
import { readAttachedWork } from '@/lib/attachedWork'
import { quickReplies } from '@/lib/quickReplies'
import { useSession } from '@/session'
import { useTheme } from '@/theme'
import { AppText, Button, Row } from '@/ui'

const emptyThread = ''
const offlineFooter = 'Модель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.'
const prompts = [
  { text: 'Что у меня сегодня?', icon: 'calendar-outline' },
  { text: 'Что сдавать по JOIN?', icon: 'book-outline' },
  { text: 'Подготовь план занятия и задание по JOIN для ИС-21', label: 'Подготовить план и задание', icon: 'document-text-outline' },
] as const
const unsent = new Map<string, Map<string, string>>()
const lastThread = new Map<string, string>()
const messageKey = (id: string) => ['chat', 'messages', id] as const

export default function ChatScreen() {
  const theme = useTheme()
  const { width, fontScale } = useWindowDimensions()
  const columns = width >= 340 && fontScale <= 1.4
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
  const [sending, setSending] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const stickToBottom = useRef(true)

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
    stickToBottom.current = true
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
    stickToBottom.current = true
    pending.current.add(thread)
    setSending(items => ({ ...items, [thread]: question }))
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
      setSending(items => ({ ...items, [thread]: '' }))
    }
  }

  const messages = history.data?.messages ?? []
  const recent = latest[id]
  const reply = recent?.reply
  const choices = reply ? quickReplies(reply, me.data?.courses ?? []) : []
  const pendingQuestion = sending[id]
  const isSending = Boolean(pendingQuestion)

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Tabs.Screen options={{
        title: showThreads ? 'История' : 'Чат',
        tabBarLabel: 'Чат',
        headerRight: () => (
          <View style={{ flexDirection: 'row' }}>
            <ChatIcon icon={showThreads ? 'arrow-back' : 'time-outline'} label={showThreads ? 'Вернуться к чату' : 'История диалогов'}
              onPress={() => { stickToBottom.current = true; setShowThreads(value => !value) }} />
            <ChatIcon icon="create-outline" label="Новый диалог" disabled={!id && isSending}
              onPress={() => selectThread(emptyThread)} />
          </View>
        ),
      }} />
      <ScrollView key={showThreads ? 'history' : id} ref={scroll} style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        contentContainerStyle={{ gap: theme.space.lg, padding: theme.space.lg }}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          if (showThreads) return
          const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
          stickToBottom.current = contentSize.height - layoutMeasurement.height - contentOffset.y < theme.space.xxxl
        }}
        onContentSizeChange={() => {
          if (!showThreads && stickToBottom.current) scroll.current?.scrollToEnd({ animated: false })
        }}>
        {showThreads ? (
          <>
            {conversations.isPending && <AppText>Загружаю диалоги…</AppText>}
            {conversations.error && <Button label="Повторить загрузку диалогов" onPress={() => void conversations.refetch()} />}
            {conversations.data?.conversations.length === 0 && <AppText>Диалогов пока нет</AppText>}
            {conversations.data?.conversations.map(thread => (
              <Row key={thread.id} title={thread.title || 'Диалог'} onPress={() => selectThread(thread.id)} />
            ))}
          </>
        ) : (
          <>
            {!id && !isSending && (
              <View style={{ gap: theme.space.lg, paddingTop: theme.space.xxl }}>
                <View style={{ gap: theme.space.xs }}>
                  <AppText variant="display">Чем помочь?</AppText>
                  <AppText tone="graphite">Спросите о занятиях или попросите подготовить материалы.</AppText>
                </View>
                <View style={{ gap: theme.space.sm }}>
                  <WorkspaceTile title={prompts[0].text} subtitle="Занятия и аудитории" icon={prompts[0].icon} background="lavender"
                    onPress={() => void send(prompts[0].text, false)} />
                  <View style={{ flexDirection: columns ? 'row' : 'column', gap: theme.space.sm }}>
                    <WorkspaceTile title={prompts[1].text} icon={prompts[1].icon} background="mint" accent="stamp"
                      onPress={() => void send(prompts[1].text, false)} />
                    <WorkspaceTile title={prompts[2].label} icon={prompts[2].icon} background="sand"
                      onPress={() => void send(prompts[2].text, false)} />
                  </View>
                </View>
              </View>
            )}
            {id && history.isPending && <AppText>Загружаю сообщения…</AppText>}
            {id && history.error && !history.data && <Button label="Повторить загрузку сообщений" onPress={() => void history.refetch()} />}
            {messages.map((message, index) => {
              if (message.role === 'user') return <Question key={index} text={message.content} />
              const offline = message.content.endsWith(offlineFooter)
              const content = offline ? message.content.slice(0, -offlineFooter.length).trimEnd() : message.content
              return (
                <View key={index} style={{ gap: theme.space.sm }}>
                  <AppText variant="label" tone="blue">Помощник</AppText>
                  <PlainText text={content} variant="body" />
                  {reply && recent.index === index && message.content === reply.text
                    ? <ChatReply reply={reply} />
                    : offline && <AppText variant="caption" tone="graphite">Без модели</AppText>}
                </View>
              )
            })}
            {choices.map(choice => (
              <Button key={choice.text} label={choice.text} variant="secondary" disabled={isSending}
                onPress={() => void send(choice.text, false)} />
            ))}
            {isSending && (
              <>
                <Question text={pendingQuestion} />
                <AppText variant="caption" tone="graphite" accessibilityLiveRegion="polite">Составляю ответ…</AppText>
              </>
            )}
          </>
        )}
      </ScrollView>
      {!showThreads && (
        <ChatComposer key={id} text={text} onChangeText={value => writeComposer(id, value)}
          onSend={() => void send(text)} busy={isSending}
          disabled={!text.trim() || Boolean(id && history.isPending)} error={errors[id]}
          attachment={attached ? work.data?.name ?? attached : undefined}
          onRemoveAttachment={() => router.setParams({ submissionId: '' })}
          onReviewAttachment={() => void send('Проверь работу по критериям задания.')}
          template={template} onTemplateChange={setTemplate} />
      )}
    </KeyboardAvoidingView>
  )
}

function Question({ text }: { text: string }) {
  const theme = useTheme()
  return (
    <View style={{
      alignSelf: 'flex-end', maxWidth: '88%', backgroundColor: theme.colors.surface,
      borderRadius: theme.space.lg, paddingVertical: theme.space.sm, paddingHorizontal: theme.space.lg,
    }}>
      <AppText selectable>{text}</AppText>
    </View>
  )
}
