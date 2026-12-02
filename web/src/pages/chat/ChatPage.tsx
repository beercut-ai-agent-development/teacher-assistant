// «Чат» at `/` and `/c/:id`, from the Astryx `ai-chat` template inside the application shell:
// the earlier conversations in a collapsible column, the conversation with the composer docked
// below it, and the desk panel beside it (resizable, docked while the conversation keeps a usable
// width; a drawer otherwise). An empty conversation is the `ai-chat-landing` template.
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { isClearedState, useClearRouterState } from '../../app/clearRouterState'
import { useMutationState } from '@tanstack/react-query'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { ChatLayout, type ChatComposerInputHandle } from '@astryxdesign/core/Chat'
import { Divider } from '@astryxdesign/core/Divider'
import { Drawer } from '@astryxdesign/core/Drawer'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { useResizable } from '@astryxdesign/core/Resizable'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden'
import { useAnnounce } from '@astryxdesign/core/hooks'
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../../api/client'
import {
  SEND_MESSAGE_KEY,
  useConversationMessages,
  useConversations,
  useLiveConversation,
  useMe,
  useSendMessage,
  useSubmission,
  type SendMessage,
} from '../../api/queries'
import { readAttachedWork } from '../../app/attachedWork'
import { useSession } from '../../app/session'
import { signedInTeacherId } from '../../app/sessionStore'
import { LoadingRows } from '../../components/states'
import { useDiscardGuard, type EditState } from '../../components/useUnsavedChanges'
import { useMediaPreference } from '../../motion/useMediaPreference'
import { ChatHeader } from './ChatHeader'
import { readDraft, restoreUnsent, writeDraft, type AttachedWork } from './composerDraft'
import { Composer } from './Composer'
import { ConversationsColumn } from './ConversationsColumn'
import { DeskDrawer, DockedDesk } from './DeskFrame'
import { DeskContent } from './DeskPanel'
import { deskTitle, type DeskItem } from './deskItem'
import { EmptyConversation } from './EmptyConversation'
import type { PresentationTemplate } from './templates'
import { Transcript, type PendingTurn } from './Transcript'
import { useElementWidth } from './useElementWidth'

/** Below 900 px the desk panel is always a drawer (the Design's «Layout»). */
const NARROW_WINDOW_QUERY = '(width < 900px)'
/** From 1280 px the earlier conversations stand in a column; narrower, they open in a drawer. */
const CONVERSATIONS_COLUMN_QUERY = '(width >= 1280px)'
/** Beside an open desk panel the column stays only from 1680 px, so the conversation keeps its measure. */
const COLUMN_WITH_DESK_QUERY = '(width >= 1680px)'

/** The conversation's narrowest usable width beside a docked panel, and the panel's own limits. */
const MIN_CHAT_WIDTH = 480
const DESK_MIN = 360
const DESK_DEFAULT = 460
const DESK_MAX = 760
const COLUMN_WIDTH = 280

/**
 * Where the chat is shown now, null while the teacher is elsewhere. Module-wide, not per page: a
 * teacher who leaves the chat and comes back gets a new page, and the reply sent from the first
 * one must still find the teacher there.
 */
let shownChatPath: string | null = null

/** The course chosen on the landing goes with the conversation it started; nothing else carries over. */
const startedWithCourse = new Map<string, string>()
const courseOf = (conversationId: string | null) => (conversationId ? (startedWithCourse.get(conversationId) ?? null) : null)

function unsentMessage(error: Error, fromComposer: boolean): string {
  const reason = error instanceof ApiError ? error.message : 'Запрос не выполнен.'
  const course = isCourseRefused(error) ? ' Выбор курса сброшен.' : ''
  const next = fromComposer ? 'Текст сообщения вернулся в поле ввода.' : 'Можно выбрать ответ ещё раз.'
  return `Ответ не получен. ${reason}${course} ${next}`
}

const isCourseRefused = (error: Error) => error instanceof ApiError && error.code === 'course_forbidden'

export function ChatPage() {
  const { id: routeId } = useParams()
  const conversationId = routeId ?? null
  const navigate = useNavigate()
  const location = useLocation()
  const clearState = useClearRouterState()
  const { teacher } = useSession()
  const teacherId = teacher?.id ?? null
  const me = useMe()
  const courses = me.data?.courses ?? []
  const conversations = useConversations()
  const history = useConversationMessages(conversationId)
  const live = useLiveConversation(conversationId)
  const announce = useAnnounce()
  const [courseId, setCourseId] = useState<string | null>(() => courseOf(conversationId))
  const [template, setTemplate] = useState<PresentationTemplate>('sage')
  const [sendError, setSendError] = useState<{ path: string; text: string } | null>(null)
  const inputRef = useRef<ChatComposerInputHandle>(null)

  const focusComposerNext = useRef(false)

  // Where the teacher is now, read by a reply that arrives later (null once they left the chat).
  useEffect(() => {
    const path = location.pathname
    shownChatPath = path
    return () => {
      if (shownChatPath === path) shownChatPath = null
    }
  }, [location.pathname])

  const send = useSendMessage({
    onUnsent: message => {
      // A quick reply never touched the composer, so nothing goes back into it.
      if (message.isFromComposer) restoreUnsent(message.teacherId, message.text, message.submission)
    },
    onReply: (reply, message) => {
      if (message.conversationId === null && message.courseId) startedWithCourse.set(reply.conversation_id, message.courseId)
      // A new conversation opens only if the teacher is still where they sent the message from.
      if (message.conversationId === null && shownChatPath === message.fromPath)
        void navigate(`/c/${encodeURIComponent(reply.conversation_id)}`, { state: { focusComposer: message.isFromComposer } })
    },
    isCurrent: message => signedInTeacherId() === message.teacherId,
  })
  // One message at a time, even for two clicks in one frame.
  const inFlight = useRef(new Set<string | null>())

  // Layout: the page's own width decides where the desk panel goes.
  const pageRef = useRef<HTMLElement>(null)
  const pageWidth = useElementWidth(pageRef)
  const isNarrowWindow = useMediaPreference(NARROW_WINDOW_QUERY)
  const isWideForColumn = useMediaPreference(CONVERSATIONS_COLUMN_QUERY)
  const isWideForColumnAndDesk = useMediaPreference(COLUMN_WITH_DESK_QUERY)
  const [desk, setDesk] = useState<DeskItem | null>(null)
  const [deskEditState, setDeskEditState] = useState<EditState>('clean')
  const discard = useDiscardGuard(deskEditState)
  const [isColumnOpen, setIsColumnOpen] = useState(false)
  const [isConversationsDrawerOpen, setIsConversationsDrawerOpen] = useState(false)
  const deskResize = useResizable({ defaultSize: DESK_DEFAULT, minSize: DESK_MIN, maxSize: DESK_MAX, autoSaveId: 'kafedra-desk-panel' })

  const columnBesideDesk = isWideForColumnAndDesk && isColumnOpen
  const roomForDesk = pageWidth - (columnBesideDesk ? COLUMN_WIDTH + 1 : 0)
  // Before the first measurement (and in tests) the window decides alone.
  const isDeskDocked = !isNarrowWindow && (pageWidth === 0 || roomForDesk >= MIN_CHAT_WIDTH + DESK_MIN)
  const deskWidth = pageWidth === 0 ? deskResize.size : Math.min(deskResize.size, roomForDesk - MIN_CHAT_WIDTH)

  // Focus: opening the panel moves into it; closing it returns to what opened it.
  const deskFrame = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  useEffect(() => {
    if (focusRequest) deskFrame.current?.focus()
  }, [focusRequest])

  const openDesk = (item: DeskItem) =>
    discard.guard(() => {
      const active = document.activeElement
      if (active instanceof HTMLElement && !deskFrame.current?.contains(active)) opener.current = active
      setDeskEditState('clean')
      setDesk(item)
      setFocusRequest(n => n + 1)
      announce(`Открыто в панели: ${deskTitle(item)}`, 'polite')
    })
  const closeDesk = () =>
    discard.guard(() => {
      setDeskEditState('clean')
      setDesk(null)
      const back = opener.current
      opener.current = null
      if (back?.isConnected) requestAnimationFrame(() => back.focus())
    })

  // Another conversation: the panel belonged to the one left. (Unsaved edits were already asked
  // about by the editor's own route guard.) A request held by the desk guard is dropped, not run.
  const shownConversation = useRef(conversationId)
  useEffect(() => {
    if (shownConversation.current === conversationId) return
    shownConversation.current = conversationId
    setDesk(null)
    setDeskEditState('closed')
    // The course belongs to a conversation: another one (or a new one) starts from its own.
    setCourseId(courseOf(conversationId))
  }, [conversationId])

  // «Новый разговор» taken on the empty conversation itself stays on «/» but is a new visit (a new
  // location key): it starts again with no course, as a new conversation does anywhere else.
  // Adjusted while rendering (React's pattern for state that follows a prop), not in an effect.
  const [shownVisit, setShownVisit] = useState(location.key)
  // The page's own state-clearing replace is not a visit: a course chosen just before it stays.
  if (shownVisit !== location.key) {
    setShownVisit(location.key)
    if (conversationId === null && !isClearedState(location.state)) setCourseId(null)
  }

  // A work attached from «Работы» («Проверить») arrives in router state; it goes into the
  // composer as an attachment once, and the state is cleared so a reload does not attach it again.
  const attachedId = readAttachedWork(location.state)
  const attached = useSubmission(attachedId)
  useEffect(() => {
    if (!attachedId || !attached.data || !teacherId) return
    const work: AttachedWork = { id: attached.data.id, name: attached.data.name, size: attached.data.size }
    writeDraft(teacherId, { ...readDraft(teacherId), attachment: work })
    clearState(location)
  }, [attachedId, attached.data, teacherId, clearState, location])

  // The message in flight for this conversation, sent by this teacher (a new one has no id yet).
  const pendingVariables = useMutationState({
    filters: { mutationKey: SEND_MESSAGE_KEY, status: 'pending' },
    select: mutation => mutation.state.variables as SendMessage,
  }).find(variables => variables.conversationId === conversationId && variables.teacherId === teacherId)
  const pending: PendingTurn | null = pendingVariables
    ? { text: pendingVariables.text, attachmentName: pendingVariables.submission?.name ?? null }
    : null
  const isBusy = pending !== null

  const sendMessage = async (text: string, attachment: AttachedWork | null, isFromComposer: boolean) => {
    const trimmed = text.trim()
    if (!trimmed || isBusy || inFlight.current.has(conversationId) || !teacherId) return
    const path = location.pathname
    inFlight.current.add(conversationId)
    setSendError(null)
    if (isFromComposer) writeDraft(teacherId, { text: '', attachment: null })
    if (isFromComposer && conversationId === null) focusComposerNext.current = true
    try {
      await send.mutateAsync(
        { conversationId, text: trimmed, template, courseId, submission: attachment, teacherId, isFromComposer, fromPath: path },
      )
    } catch (error) {
      if (conversationId === null) focusComposerNext.current = false
      if (error instanceof Error && isCourseRefused(error)) setCourseId(null)
      if (shownChatPath === path && error instanceof Error && !(error instanceof ApiError && error.status === 401))
        setSendError({ path, text: unsentMessage(error, isFromComposer) })
    } finally {
      inFlight.current.delete(conversationId)
    }
  }

  const quickReply = (text: string) => {
    void sendMessage(text, null, false)
    inputRef.current?.focus()
  }

  const suggest = (prompt: string) => {
    writeDraft(teacherId, { ...readDraft(teacherId), text: prompt })
    inputRef.current?.focus()
  }

  const liveData = live.data
  const liveTurns = liveData?.turns ?? []
  const stored = history.data?.messages ?? []
  const shownStored = liveData ? stored.slice(0, liveData.baseline) : stored
  const hasContent = liveTurns.length > 0 || history.data !== undefined
  const isEmpty = conversationId === null && !pending && !liveTurns.length
  // The loading view only when there is nothing to show yet; the error view likewise.
  const isLoadingView = conversationId !== null && history.isPending && !liveTurns.length
  const isErrorView = Boolean(history.error) && !hasContent
  const title =
    conversationId === null
      ? 'Новый разговор'
      : (conversations.data?.conversations.find(c => c.id === conversationId)?.title ?? 'Разговор')

  // After the landing gave way to the transcript, the composer there takes the focus back.
  const isTranscriptShown = !isEmpty && !isLoadingView && !isErrorView
  // The page may mount anew at `/c/{id}`, so the wish is kept until the new conversation is on view.
  useEffect(() => {
    const fromNavigation = location.state?.focusComposer === true
    if (!isTranscriptShown || (!focusComposerNext.current && !fromNavigation)) return
    inputRef.current?.focus()
    focusComposerNext.current = false
    if (fromNavigation) clearState(location)
  }, [isTranscriptShown, location, clearState])

  const composer = (isLanding: boolean) => (
    <Composer
      teacherId={teacherId}
      isBusy={isBusy}
      isDisabled={isLoadingView || isErrorView}
      onSend={(text, attachment) => void sendMessage(text, attachment, true)}
      template={template}
      onTemplateChange={setTemplate}
      error={sendError?.path === location.pathname ? sendError.text : null}
      inputRef={inputRef}
      isLanding={isLanding}
    />
  )

  let conversation
  if (isEmpty) {
    conversation = <EmptyConversation composer={composer(true)} onSuggestion={suggest} />
  } else if (isLoadingView) {
    conversation = <LoadingRows label="Загружаю разговор" rows={4} />
  } else if (isErrorView && history.error) {
    const isMissing = history.error instanceof ApiError && history.error.code === 'conversation_not_found'
    conversation = (
      <VStack padding={6}>
        {isMissing ? (
          <EmptyState
            headingLevel={2}
            icon={<Icon icon={ChatBubbleLeftRightIcon} size="lg" />}
            title="Разговор не найден"
            description="Возможно, стенд сбросили. Начните новый разговор."
            actions={<Button label="Новый разговор" href="/" />}
          />
        ) : (
          <Banner
            status="error"
            title="Разговор не загрузился"
            description={history.error.message}
            endContent={<Button label="Повторить" size="sm" onClick={() => void history.refetch()} />}
          />
        )}
      </VStack>
    )
  } else {
    conversation = (
      <>
        {history.error && (
          // A refresh failed but the conversation is here: it stays, and the failure is said quietly.
          <HStack gap={2} vAlign="center" paddingInline={3} paddingBlock={1} role="status">
            <StackItem size="fill">
              <Text type="supporting" color="secondary">
                Разговор не обновился: {history.error.message}
              </Text>
            </StackItem>
            <Button label="Повторить" variant="ghost" size="sm" isLoading={history.isFetching} onClick={() => void history.refetch()} />
          </HStack>
        )}
        <ChatLayout density="balanced" composer={composer(false)}>
          <Transcript
            stored={shownStored}
            live={liveTurns}
            pending={pending}
            courses={courses}
            onOpen={openDesk}
            onSend={quickReply}
          />
        </ChatLayout>
      </>
    )
  }

  // With the desk panel docked, a column fits only on a very wide screen; otherwise it is a drawer.
  const isColumnWide = isWideForColumn && (desk === null || !isDeskDocked || isWideForColumnAndDesk)
  const toggleConversations = () => {
    if (isColumnWide) setIsColumnOpen(open => !open)
    else setIsConversationsDrawerOpen(true)
  }
  const isColumnShown = isColumnWide && isColumnOpen

  const deskBody = desk && <DeskContent item={desk} onShow={openDesk} onEditStateChange={setDeskEditState} />

  return (
    <VStack className="reload-chat" height="100%" width="100%" ref={pageRef}>
      <VisuallyHidden as="h1">Чат</VisuallyHidden>
      <Layout
        height="fill"
        content={
          <LayoutContent padding={0}>
            <HStack height="100%">
              {isColumnShown && (
                <>
                  <StackItem>
                    <VStack width={COLUMN_WIDTH} height="100%" isScrollable>
                      <ConversationsColumn currentId={conversationId} />
                    </VStack>
                  </StackItem>
                  <Divider orientation="vertical" />
                </>
              )}
              <StackItem size="fill">
                <VStack
                  className="reload-chat-surface"
                  data-view={isEmpty ? 'landing' : 'transcript'}
                  data-thinking={isBusy ? '' : undefined}
                  height="100%">
                  <ChatHeader
                    title={isEmpty ? null : title}
                    courses={courses}
                    courseId={courseId}
                    onCourse={setCourseId}
                    isColumnWide={isColumnWide}
                    isColumnShown={isColumnShown}
                    onToggleConversations={toggleConversations}
                    hasNewConversation={conversationId !== null}
                    isCompact={isNarrowWindow}
                  />
                  {conversation}
                </VStack>
              </StackItem>
              {desk && isDeskDocked && (
                <DockedDesk
                  title={deskTitle(desk)}
                  width={deskWidth}
                  resizable={{ ...deskResize, size: deskWidth }}
                  onClose={closeDesk}
                  frameRef={deskFrame}>
                  {deskBody}
                </DockedDesk>
              )}
            </HStack>
          </LayoutContent>
        }
      />
      {!isDeskDocked && (
        <DeskDrawer title={desk ? deskTitle(desk) : null} onClose={closeDesk}>
          {deskBody}
        </DeskDrawer>
      )}
      {!isColumnWide && (
        <Drawer
          isOpen={isConversationsDrawerOpen}
          onOpenChange={setIsConversationsDrawerOpen}
          label="Разговоры"
          side="start"
          width={320}
          experimental={{ isFullWidthOnMobile: true }}>
          <ConversationsColumn currentId={conversationId} onNavigate={() => setIsConversationsDrawerOpen(false)} />
        </Drawer>
      )}
      {discard.dialog}
    </VStack>
  )
}
