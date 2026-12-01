// «Чат» at `/` and `/c/:id`, from the Astryx `ai-chat` template inside the application shell:
// the earlier conversations in a collapsible column, the conversation with the composer docked
// below it, and the desk panel beside it (resizable; a drawer below 900 px). An empty
// conversation is the `ai-chat-landing` template.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { useMutationState } from '@tanstack/react-query'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { ChatLayout, type ChatComposerInputHandle } from '@astryxdesign/core/Chat'
import { Divider } from '@astryxdesign/core/Divider'
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { Section } from '@astryxdesign/core/Section'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Toolbar } from '@astryxdesign/core/Toolbar'
import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden'
import { ChatBubbleLeftRightIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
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
import { LoadingRows } from '../../components/states'
import { useDiscardGuard } from '../../components/useUnsavedChanges'
import { useMediaPreference } from '../../motion/useMediaPreference'
import { readDraft, restoreUnsent, writeDraft, type AttachedWork } from './composerDraft'
import { Composer } from './Composer'
import type { PresentationTemplate } from './templates'
import { ConversationsColumn } from './ConversationsColumn'
import { DeskContent } from './DeskPanel'
import { deskTitle, type DeskItem } from './deskItem'
import { EmptyConversation } from './EmptyConversation'
import { Transcript, type PendingTurn } from './Transcript'

/** Below 900 px the desk panel is a drawer (the Design's «Layout»). */
const DESK_DRAWER_QUERY = '(width < 900px)'
/** From 1280 px the earlier conversations stand in a column; narrower, they open in a drawer. */
const CONVERSATIONS_COLUMN_QUERY = '(width >= 1280px)'
/** Beside an open desk panel the column stays only from 1680 px, so the conversation keeps its measure. */
const COLUMN_WITH_DESK_QUERY = '(width >= 1680px)'

// Frame of the `ai-chat` template: the chat column flexes beside the panel.
const root: CSSProperties = { height: '100%', width: '100%', minHeight: 0 }
const chatColumn: CSSProperties = { flex: 1, width: '100%', minWidth: 0, height: '100%' }
const chatLayout: CSSProperties = { flex: 1, minHeight: 0 }
const deskScroll: CSSProperties = { flex: 1, overflowY: 'auto' }
const columnScroll: CSSProperties = { overflowY: 'auto', flexShrink: 0 }

/** What a failed turn says under the composer; the text went back into it. */
function unsentMessage(error: Error): string {
  const reason = error instanceof ApiError ? error.message : 'Запрос не выполнен.'
  return `Ответ не получен. ${reason} Текст сообщения вернулся в поле ввода.`
}

export function ChatPage() {
  const { id: routeId } = useParams()
  const conversationId = routeId ?? null
  const navigate = useNavigate()
  const location = useLocation()
  const { teacher } = useSession()
  const teacherId = teacher?.id ?? null
  const me = useMe()
  const courses = me.data?.courses ?? []
  const conversations = useConversations()
  const history = useConversationMessages(conversationId)
  const live = useLiveConversation(conversationId)
  const send = useSendMessageWithRestore()
  const [template, setTemplate] = useState<PresentationTemplate>('sage')
  const [sendError, setSendError] = useState<string | null>(null)
  const inputRef = useRef<ChatComposerInputHandle>(null)

  // Desk panel, its unsaved-changes question, and the conversations column.
  const isDeskDrawer = useMediaPreference(DESK_DRAWER_QUERY)
  const isWideForColumn = useMediaPreference(CONVERSATIONS_COLUMN_QUERY)
  const isWideForColumnAndDesk = useMediaPreference(COLUMN_WITH_DESK_QUERY)
  const [desk, setDesk] = useState<DeskItem | null>(null)
  const [isDeskDirty, setIsDeskDirty] = useState(false)
  const discard = useDiscardGuard(isDeskDirty)
  const [isColumnOpen, setIsColumnOpen] = useState(true)
  const [isConversationsDrawerOpen, setIsConversationsDrawerOpen] = useState(false)
  const deskResize = useResizable({ defaultSize: 460, minSize: 360, maxSize: 760, autoSaveId: 'kafedra-desk-panel' })

  const openDesk = (item: DeskItem) =>
    discard.guard(() => {
      setIsDeskDirty(false)
      setDesk(item)
    })
  const closeDesk = () =>
    discard.guard(() => {
      setIsDeskDirty(false)
      setDesk(null)
    })

  // A work attached from «Работы» («Проверить») arrives in router state; it goes into the
  // composer as an attachment once, and the state is cleared so a reload does not attach it again.
  const attachedId = readAttachedWork(location.state)
  const attached = useSubmission(attachedId)
  useEffect(() => {
    if (!attachedId || !attached.data || !teacherId) return
    const work: AttachedWork = { id: attached.data.id, name: attached.data.name, size: attached.data.size }
    writeDraft(teacherId, { ...readDraft(teacherId), attachment: work })
    void navigate(location.pathname, { replace: true, state: null })
  }, [attachedId, attached.data, teacherId, navigate, location.pathname])

  // The message in flight for this conversation (a new one has no id yet).
  const pendingVariables = useMutationState({
    filters: { mutationKey: SEND_MESSAGE_KEY, status: 'pending' },
    select: mutation => mutation.state.variables as SendMessage,
  }).find(variables => variables.conversationId === conversationId)
  const pending: PendingTurn | null = pendingVariables
    ? { text: pendingVariables.text, attachmentName: pendingVariables.submission?.name ?? null }
    : null
  const isBusy = pending !== null

  const sendMessage = (text: string, attachment: AttachedWork | null) => {
    const trimmed = text.trim()
    if (!trimmed || isBusy || !teacherId) return
    setSendError(null)
    // The work goes with this message only; the composer is emptied at once.
    writeDraft(teacherId, { text: '', attachment: null })
    send.mutate(
      { conversationId, text: trimmed, template, submission: attachment, teacherId },
      {
        onSuccess: reply => {
          if (conversationId === null) void navigate(`/c/${encodeURIComponent(reply.conversation_id)}`)
        },
        onError: error => {
          if (!(error instanceof ApiError && error.status === 401)) setSendError(unsentMessage(error))
        },
      },
    )
  }

  const suggest = (prompt: string) => {
    writeDraft(teacherId, { ...readDraft(teacherId), text: prompt })
    inputRef.current?.focus()
  }

  const isHistoryLoading = conversationId !== null && history.isPending
  const composer = (isLanding: boolean) => (
    <Composer
      teacherId={teacherId}
      isBusy={isBusy}
      isDisabled={isHistoryLoading || Boolean(history.error)}
      onSend={sendMessage}
      template={template}
      onTemplateChange={setTemplate}
      error={sendError}
      inputRef={inputRef}
      isLanding={isLanding}
    />
  )

  const liveData = live.data
  const stored = history.data?.messages ?? []
  const shownStored = liveData ? stored.slice(0, liveData.baseline) : stored
  const liveTurns = liveData?.turns ?? []
  const isEmpty = conversationId === null && !pending && !liveTurns.length
  const title =
    conversationId === null
      ? 'Новый разговор'
      : (conversations.data?.conversations.find(c => c.id === conversationId)?.title ?? 'Разговор')

  let conversation
  if (isEmpty) {
    conversation = <EmptyConversation teacherName={teacher?.name ?? null} composer={composer(true)} onSuggestion={suggest} />
  } else if (isHistoryLoading) {
    conversation = <LoadingRows label="Загружаю разговор" rows={4} />
  } else if (history.error) {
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
      <ChatLayout density="balanced" style={chatLayout} composer={composer(false)}>
        <Transcript
          stored={shownStored}
          live={liveTurns}
          pending={pending}
          courses={courses}
          onOpen={openDesk}
          onSend={text => sendMessage(text, null)}
        />
      </ChatLayout>
    )
  }

  // With the desk panel open, a column fits only on a very wide screen; otherwise it is a drawer.
  const isColumnWide = isWideForColumn && (desk === null || isDeskDrawer || isWideForColumnAndDesk)
  const toggleConversations = () => {
    if (isColumnWide) setIsColumnOpen(open => !open)
    else setIsConversationsDrawerOpen(true)
  }
  const isColumnShown = isColumnWide && isColumnOpen

  const deskBody = desk && <DeskContent item={desk} onShow={openDesk} onDirtyChange={setIsDeskDirty} />

  return (
    <VStack style={root}>
      <VisuallyHidden as="h1">Чат</VisuallyHidden>
      <Layout
        height="fill"
        content={
          <LayoutContent padding={0}>
            <HStack height="100%">
              {isColumnShown && (
                <>
                  <VStack width={280} height="100%" style={columnScroll}>
                    <ConversationsColumn currentId={conversationId} />
                  </VStack>
                  <Divider orientation="vertical" />
                </>
              )}
              <VStack style={chatColumn}>
                {/* The conversation's header: its title cut to one line, then the two actions. */}
                <VStack>
                  <HStack gap={2} vAlign="center" paddingInline={3} paddingBlock={2} role="toolbar" aria-label="Разговор">
                    <StackItem size="fill">
                      <Text weight="medium" maxLines={1}>
                        {title}
                      </Text>
                    </StackItem>
                    <Button
                      label={isColumnShown ? 'Скрыть разговоры' : 'Разговоры'}
                      variant="ghost"
                      size="sm"
                      icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
                      isIconOnly={!isColumnWide}
                      onClick={toggleConversations}
                    />
                    {conversationId !== null && (
                      <Button
                        label="Новый разговор"
                        variant="ghost"
                        size="sm"
                        icon={<Icon icon={PlusIcon} size="sm" />}
                        isIconOnly={isDeskDrawer}
                        href="/"
                      />
                    )}
                  </HStack>
                  <Divider />
                </VStack>
                {conversation}
              </VStack>
              {desk && !isDeskDrawer && (
                <>
                  <ResizeHandle
                    direction="horizontal"
                    resizable={deskResize.props}
                    isReversed
                    pillPlacement="start"
                    hasDivider
                    label="Ширина панели"
                  />
                  <Card variant="transparent" height="100%" width={deskResize.size} role="complementary" aria-label={deskTitle(desk)}>
                    <VStack height="100%">
                      <Toolbar
                        label="Панель"
                        dividers={['bottom']}
                        startContent={
                          <Text weight="semibold" maxLines={1}>
                            {deskTitle(desk)}
                          </Text>
                        }
                        endContent={
                          <Button
                            label="Закрыть панель"
                            variant="ghost"
                            size="sm"
                            icon={<Icon icon={XMarkIcon} size="sm" />}
                            isIconOnly
                            onClick={closeDesk}
                          />
                        }
                      />
                      <Section variant="transparent" style={deskScroll}>
                        <StackItem>{deskBody}</StackItem>
                      </Section>
                    </VStack>
                  </Card>
                </>
              )}
            </HStack>
          </LayoutContent>
        }
      />
      {isDeskDrawer && (
        <Drawer
          isOpen={desk !== null}
          onOpenChange={open => !open && closeDesk()}
          label={desk ? deskTitle(desk) : 'Панель'}
          width={560}
          experimental={{ isFullWidthOnMobile: true }}>
          {desk && (
            <Layout
              header={<DrawerHeader title={deskTitle(desk)} onOpenChange={open => !open && closeDesk()} />}
              content={<LayoutContent>{deskBody}</LayoutContent>}
            />
          )}
        </Drawer>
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

/**
 * The send mutation, which puts a message that got no reply back into the composer: the
 * callbacks of `useMutation` run even when a 401 has already replaced this screen with sign-in.
 */
function useSendMessageWithRestore() {
  return useSendMessage({
    onUnsent: ({ teacherId, text, submission }) => restoreUnsent(teacherId, text, submission),
  })
}
