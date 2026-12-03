// «Чат»: the conversation with the assistant. The empty conversation offers three tiles; a
// conversation shows its stored messages (text only, as the history returns them), then the turns
// of this session with their whole replies, then the message in flight with «Составляю ответ…».
// The header switches to the list of earlier conversations and starts a new one. What the teacher
// has typed, the attached work and the chosen course live outside the screen (`lib/chatDraft`), so
// they survive a 401 and a failed send; the text is cleared only after a reply to it.
import { useMutationState } from '@tanstack/react-query'
import Ionicons from '@expo/vector-icons/Ionicons'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Platform, ScrollView, View, useWindowDimensions } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { ApiError, errorMessage } from '@/api/client'
import {
  chatKeys,
  isCurrentSession,
  useConversationMessages,
  useConversations,
  useLiveConversation,
  useMe,
  useSendMessage,
  useSubmission,
  type AttachedWork,
  type SendMessage,
} from '@/api/queries'
import type { AgentReply, CourseInfo, StoredMessage } from '@/api/types'
import { ChatComposer, ChatIcon } from '@/components/ChatComposer'
import { ChatReply, QuickReplies } from '@/components/ChatReply'
import { AssistantOrb, Composing } from '@/components/chat/AssistantOrb'
import { ChatSheet, type ChatSheetItem } from '@/components/chat/ChatSheet'
import { ReplyText } from '@/components/chat/ReplyText'
import { WorkspaceTile } from '@/components/WorkspaceTile'
import { ATTACHED_WORK_PARAM, readAttachedWork } from '@/lib/attachedWork'
import {
  NEW_CONVERSATION,
  attachWork,
  attachedWork,
  chooseCourse,
  chosenCourse,
  composerText,
  setComposerText,
  showThread,
  shownThread,
  useChatDraft,
} from '@/lib/chatDraft'
import { formatDayTime, plural } from '@/lib/format'
import type { PresentationTemplate } from '@/lib/replyParts'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useSession } from '@/session'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, Row, ScreenHeader, useAnnouncement, useRetry } from '@/ui'

const prompts = [
  { text: 'Что у меня сегодня?', icon: 'calendar-outline' },
  { text: 'Что сдавать по JOIN?', icon: 'book-outline' },
  { text: 'Подготовь план занятия и задание по JOIN для ИС-21', label: 'Подготовить план и задание', icon: 'document-text-outline' },
] as const

const REVIEW_REQUEST = 'Проверь работу по критериям задания.'

/**
 * One message at a time per conversation and session, even for two taps in one frame (module-wide:
 * a remount keeps it).
 */
const inFlight = new Set<string>()

const isCourseRefused = (error: unknown) => error instanceof ApiError && error.code === 'course_forbidden'

function unsentMessage(error: unknown, fromComposer: boolean): string {
  const course = isCourseRefused(error) ? ' Выбор курса сброшен.' : ''
  const next = fromComposer ? 'Текст сообщения остался в поле ввода.' : 'Можно выбрать ответ ещё раз.'
  return `Ответ не получен. ${errorMessage(error)}${course} ${next}`
}

/**
 * A reply is in: a new conversation opens only if the teacher is still on the new one; the text and
 * the work sent from the composer leave it, unless the teacher has typed or attached something else
 * meanwhile. Runs even when the screen is gone.
 */
function onReply(reply: AgentReply, message: SendMessage) {
  const thread = message.conversationId ?? NEW_CONVERSATION
  if (message.conversationId === null) {
    if (message.courseId) chooseCourse(reply.conversation_id, message.courseId)
    if (shownThread() === NEW_CONVERSATION) {
      chooseCourse(NEW_CONVERSATION, null)
      // What the teacher typed while the first reply ran goes with them into the conversation.
      const typed = composerText(NEW_CONVERSATION)
      if (typed && !(message.isFromComposer && typed.trim() === message.text)) {
        setComposerText(reply.conversation_id, typed)
        setComposerText(NEW_CONVERSATION, '')
      }
      showThread(reply.conversation_id)
    }
  }
  if (message.isFromComposer && composerText(thread).trim() === message.text) setComposerText(thread, '')
  if (message.submission && attachedWork()?.id === message.submission.id) attachWork(null)
}

export default function ChatScreen() {
  const theme = useTheme()
  const { width, fontScale } = useWindowDimensions()
  const columns = width >= 340 && fontScale <= 1.4
  // The composer stays above the floating tab bar; with the keyboard up it sits right on the keyboard.
  const tabBarInset = useTabBarInset()
  const { token } = useSession()
  const draft = useChatDraft()
  const id = draft.thread
  const me = useMe()
  const courses = me.data?.courses ?? []
  const [showThreads, setShowThreads] = useState(false)
  const conversations = useConversations({ enabled: showThreads })
  const history = useConversationMessages(id || null)
  const live = useLiveConversation(id || null)
  const [template, setTemplate] = useState<PresentationTemplate>('sage')
  const [sheet, setSheet] = useState<ChatSheetItem | null>(null)
  const [sendError, setSendError] = useState<{ thread: string; text: string } | null>(null)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const stickToBottom = useRef(true)

  // «Проверить» on «Работы» hands the work over in the route (`submissionId`); it goes into the
  // composer once, named as the server names it (never by its id: unnamed until read). The route
  // keeps it until the work is sent or removed.
  const handedOver = readAttachedWork(useLocalSearchParams())
  const work = draft.work
  const unnamed = work && !work.name ? work.id : null
  const namedWork = useSubmission(unnamed ?? '', { enabled: Boolean(unnamed) })
  const takenOver = useRef<string | null>(null)
  const handedOverNow = useRef(handedOver)
  useEffect(() => {
    handedOverNow.current = handedOver
    if (!handedOver) {
      takenOver.current = null
      return
    }
    if (takenOver.current === handedOver) return
    takenOver.current = handedOver
    attachWork({ id: handedOver, name: attachedWork()?.id === handedOver ? attachedWork()!.name : null })
  }, [handedOver])
  useEffect(() => {
    const named = namedWork.data
    const current = attachedWork()
    if (named && current?.id === named.id && current.name !== named.name) attachWork({ id: named.id, name: named.name })
  }, [namedWork.data])
  const letGoOfWork = (submission: AttachedWork) => {
    if (handedOverNow.current === submission.id) router.setParams({ [ATTACHED_WORK_PARAM]: '' })
  }

  const send = useSendMessage({ onReply })
  // The message in flight for this conversation, sent in this session (a new one has no id yet).
  const pending = useMutationState({
    filters: { mutationKey: chatKeys.send, status: 'pending' },
    select: mutation => mutation.state.variables as SendMessage,
  }).find(message => (message.conversationId ?? NEW_CONVERSATION) === id && message.token === token)
  const isBusy = Boolean(pending)

  async function sendMessage(value: string, isFromComposer: boolean, submission: AttachedWork | null) {
    const text = value.trim()
    const thread = id
    const slot = `${token}\n${thread}`
    if (!text || !token || inFlight.has(slot) || isBusy) return
    inFlight.add(slot)
    stickToBottom.current = true
    setSendError(null)
    const message: SendMessage = {
      conversationId: thread || null,
      text,
      courseId: chosenCourse(thread),
      template,
      // The sent message shows the work's name, or a neutral word if it was never read.
      submission: submission && { id: submission.id, name: submission.name ?? 'Работа' },
      isFromComposer,
      token,
      storedBefore: thread ? (history.data?.messages.length ?? 0) : 0,
    }
    // No `finally`: the React Compiler cannot compile a component that has one, and this screen is
    // meant to be compiled (the tests run it compiled, as the phone does). The catch takes every error.
    try {
      await send.mutateAsync(message)
      if (submission) letGoOfWork(submission)
    } catch (error) {
      if (isCourseRefused(error)) chooseCourse(thread, null)
      // A 401 has signed the teacher out: the text waits in the composer for the next sign-in.
      if (isCurrentSession(message) && !(error instanceof ApiError && error.status === 401)) {
        setSendError({ thread, text: unsentMessage(error, isFromComposer) })
      }
    }
    inFlight.delete(slot)
  }

  function selectThread(thread: string) {
    stickToBottom.current = true
    if (thread === NEW_CONVERSATION) chooseCourse(NEW_CONVERSATION, null)
    showThread(thread)
    setShowThreads(false)
  }

  const quickReply = (text: string) => void sendMessage(text, false, null)
  const liveTurns = live.data?.turns ?? []
  const stored = history.data?.messages ?? []
  // The stored messages before this session's turns; while a message is in flight, those before it
  // (the server has already stored the question, and the pending bubble shows it).
  const shownStored = live.data ? stored.slice(0, live.data.baseline) : pending ? stored.slice(0, pending.storedBefore) : stored
  const hasContent = liveTurns.length > 0 || history.data !== undefined
  const isEmpty = !id && !pending && !liveTurns.length
  const isLoadingView = Boolean(id) && history.isPending && !liveTurns.length
  const isErrorView = Boolean(history.error) && !hasContent
  // A refresh failed but the conversation is here: it stays, and the failure is said quietly.
  const refreshFailure = !isEmpty && !isLoadingView && !isErrorView && history.error ? `Разговор не обновился: ${errorMessage(history.error)}` : null
  const refreshAsked = useRetry(history.error)
  useAnnouncement(refreshAsked.isAsked ? null : refreshFailure)
  const text = draft.text

  let transcript
  if (isEmpty) {
    transcript = (
      <View style={{ gap: theme.space.lg, paddingTop: theme.space.xxl }}>
        <AssistantOrb size={56} />
        <View style={{ gap: theme.space.xs }}>
          <AppText variant="display">Чем помочь?</AppText>
          <AppText tone="graphite">Спросите о занятиях или попросите подготовить материалы.</AppText>
        </View>
        <View style={{ gap: theme.space.sm }}>
          <WorkspaceTile title={prompts[0].text} subtitle="Занятия и аудитории" icon={prompts[0].icon} background="lavender"
            onPress={() => quickReply(prompts[0].text)} />
          <View style={{ flexDirection: columns ? 'row' : 'column', gap: theme.space.sm }}>
            <WorkspaceTile title={prompts[1].text} icon={prompts[1].icon} background="mint" accent="stamp"
              onPress={() => quickReply(prompts[1].text)} />
            <WorkspaceTile title={prompts[2].label} icon={prompts[2].icon} background="sand"
              onPress={() => quickReply(prompts[2].text)} />
          </View>
        </View>
      </View>
    )
  } else if (isLoadingView) {
    transcript = <LoadingView label="Загружаю разговор" />
  } else if (isErrorView && history.error) {
    transcript =
      history.error instanceof ApiError && history.error.code === 'conversation_not_found' ? (
        <EmptyView icon="chatbubbles-outline" title="Разговор не найден" description="Возможно, стенд сбросили. Начните новый разговор."
          action={{ label: 'Новый разговор', onPress: () => selectThread(NEW_CONVERSATION) }} />
      ) : (
        <ErrorView title="Разговор не загрузился" error={history.error} onRetry={() => void history.refetch()} isRetrying={history.isFetching} />
      )
  } else {
    const lastStored = shownStored.length - 1
    const lastLive = liveTurns.length - 1
    transcript = (
      <>
        {refreshFailure ? (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm }}>
            <AppText variant="caption" tone="graphite" style={{ flex: 1 }}>
              {refreshFailure}
            </AppText>
            <Button label="Повторить" variant="ghost" isLoading={history.isFetching} onPress={() => refreshAsked.retry(() => void history.refetch())} />
          </View>
        ) : null}
        {shownStored.map((message, index) =>
          message.role === 'user' ? (
            <Question key={`s${index}`} text={message.content} />
          ) : (
            <StoredReply key={`s${index}`} message={message} courses={courses} isBusy={isBusy} onSend={quickReply}
              isLatest={index === lastStored && !liveTurns.length && !isBusy} />
          ),
        )}
        {liveTurns.map((turn, index) => (
          <View key={turn.key} style={{ gap: theme.space.lg }}>
            <Question text={turn.text} attachmentName={turn.attachmentName} />
            <View style={{ gap: theme.space.sm }}>
              <Speaker />
              <ChatReply reply={turn.reply} replyKey={turn.key} isFresh isLatest={index === lastLive && !isBusy}
                courses={courses} isBusy={isBusy} onSend={quickReply} onOpen={setSheet} />
            </View>
          </View>
        ))}
        {pending ? (
          <>
            <Question text={pending.text} attachmentName={pending.submission?.name ?? null} />
            <Composing />
          </>
        ) : null}
      </>
    )
  }

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title={showThreads ? 'Разговоры' : 'Чат'} right={
        <View style={{ flexDirection: 'row' }}>
          <ChatIcon icon={showThreads ? 'arrow-back' : 'time-outline'} label={showThreads ? 'Вернуться к разговору' : 'Разговоры'}
            onPress={() => { stickToBottom.current = true; setShowThreads(value => !value) }} />
          <ChatIcon icon="create-outline" label="Новый разговор" disabled={!id && isBusy}
            onPress={() => selectThread(NEW_CONVERSATION)} />
        </View>
      } />
      <KeyboardAvoidingView style={{ flex: 1, marginBottom: tabBarInset }} behavior="padding" automaticOffset>
        <ScrollView ref={scroll} style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          contentContainerStyle={{ gap: theme.space.lg, padding: theme.space.lg, flexGrow: 1 }}
          scrollEventThrottle={32}
          onScroll={({ nativeEvent }) => {
            if (showThreads) return
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
            stickToBottom.current = contentSize.height - layoutMeasurement.height - contentOffset.y < theme.space.xxxl
          }}
          onContentSizeChange={() => {
            if (!showThreads && stickToBottom.current) scroll.current?.scrollToEnd({ animated: false })
          }}>
          {showThreads ? <Conversations currentId={id} onSelect={selectThread} query={conversations} /> : transcript}
        </ScrollView>
        {!showThreads && (
          <ChatComposer key={id} text={text} onChangeText={value => setComposerText(id, value)}
            onSend={() => void sendMessage(text, true, work)} busy={isBusy}
            disabled={!text.trim() || isLoadingView || isErrorView}
            error={sendError?.thread === id ? sendError.text : undefined}
            attachment={work ? { name: work.name, isUnavailable: namedWork.isError } : undefined}
            onRemoveAttachment={() => {
              if (work) letGoOfWork(work)
              attachWork(null)
            }}
            onReviewAttachment={() => void sendMessage(REVIEW_REQUEST, true, work)}
            isReviewDisabled={isLoadingView || isErrorView}
            template={template} onTemplateChange={setTemplate}
            courses={courses} courseId={draft.courseId} onCourseChange={courseId => chooseCourse(id, courseId)} />
        )}
      </KeyboardAvoidingView>
      <ChatSheet item={sheet} onClose={() => setSheet(null)} />
    </View>
  )
}

function Conversations({ currentId, onSelect, query }: {
  currentId: string
  onSelect: (id: string) => void
  query: ReturnType<typeof useConversations>
}) {
  const theme = useTheme()
  if (query.isPending) return <LoadingView label="Загружаю разговоры" />
  if (query.error) {
    return <ErrorView title="Разговоры не загрузились" error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
  }
  const items = query.data.conversations
  if (!items.length) {
    return <EmptyView icon="chatbubbles-outline" title="Разговоров пока нет" description="Здесь появятся ваши разговоры."
      action={{ label: 'Новый разговор', onPress: () => onSelect(NEW_CONVERSATION) }} />
  }
  return (
    <View>
      {items.map(item => {
        const title = item.title || 'Без названия'
        const subtitle = `${formatDayTime(item.created_at)}, ${item.messages} ${plural(item.messages, ['сообщение', 'сообщения', 'сообщений'])}`
        const isCurrent = item.id === currentId
        return (
          <Row key={item.id} title={title} subtitle={subtitle} onPress={() => onSelect(item.id)}
            accessibilityLabel={`${title}, ${subtitle}${isCurrent ? ', открыт' : ''}`}
            trailing={isCurrent ? <Ionicons name="checkmark" size={20} color={theme.colors.blue} accessibilityElementsHidden /> : undefined} />
        )
      })}
    </View>
  )
}

/** Who speaks: the assistant's mark (the orb at rest) and its name, above each of its replies. */
function Speaker() {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm }}>
      <AssistantOrb size={20} />
      <AppText variant="caption" tone="graphite" style={{ fontFamily: theme.fonts.uiSemiBold, letterSpacing: 0.14 }}>
        Помощник
      </AppText>
    </View>
  )
}

/** A stored reply: its text as the history returns it, and quick replies when it is the last one. */
function StoredReply({ message, courses, isBusy, isLatest, onSend }: {
  message: StoredMessage
  courses: readonly CourseInfo[]
  isBusy: boolean
  isLatest: boolean
  onSend: (text: string) => void
}) {
  const theme = useTheme()
  return (
    <View style={{ gap: theme.space.sm }}>
      <Speaker />
      <ReplyText text={message.content} sources={[]} />
      {isLatest ? <QuickReplies reply={{ text: message.content }} courses={courses} isBusy={isBusy} onSend={onSend} /> : null}
    </View>
  )
}

function Question({ text, attachmentName = null }: { text: string; attachmentName?: string | null }) {
  const theme = useTheme()
  return (
    <View style={{ alignSelf: 'flex-end', maxWidth: '80%', gap: theme.space.xs, alignItems: 'flex-end' }}>
      {attachmentName ? (
        <View accessible accessibilityLabel={`Прикреплённая работа: ${attachmentName}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.xs, paddingHorizontal: theme.space.sm, minHeight: 20,
            borderRadius: theme.radius.token, backgroundColor: theme.colors.neutral }}>
          <Ionicons name="attach-outline" size={16} color={theme.colors.ink} />
          <AppText variant="caption" style={{ fontFamily: theme.fonts.uiMedium, flexShrink: 1 }}>{attachmentName}</AppText>
        </View>
      ) : null}
      <View style={{
        backgroundColor: theme.colors.surface,
        borderWidth: 1, borderColor: theme.colors.hairline,
        borderRadius: theme.radius.bubble, borderBottomRightRadius: theme.radius.bubbleTail,
        paddingVertical: theme.space.md, paddingHorizontal: theme.space.lg,
      }}>
        <AppText selectable>{text}</AppText>
      </View>
    </View>
  )
}
