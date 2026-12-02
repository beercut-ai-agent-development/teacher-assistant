// A reply of the assistant, in the web's order: the text with its citations and its sources, a
// notice when the turn was cut short, the line of the turn (with the chip «Без модели» when the
// server answered without the model), the cards (drafts, files, review, preview, publication), and
// quick replies for a question the server asked. A stored reply has its text only (`StoredReply`).
import { Pressable, View } from 'react-native'

import type { AgentReply, CourseInfo } from '@/api/types'
import { quickReplies, type ReplyForQuickReplies } from '@/lib/quickReplies'
import { replyDrafts, withoutPreviewBody, withoutSourcesBlock } from '@/lib/replyParts'
import { toolLabel } from '@/lib/labels'
import { useTheme } from '@/theme'
import { AppText, Button, Notice } from '@/ui'
import { DraftCard, FilesCard, PublicationCard, ReviewCard } from './chat/cards'
import type { ChatSheetItem } from './chat/ChatSheet'
import { ChatPreviewCard } from './chat/ChatPreviewCard'
import { ReplyText } from './chat/ReplyText'
import { TurnLine } from './chat/TurnLine'

const STATUS_NOTICES: Partial<Record<AgentReply['status'], { title: string; description: string }>> = {
  llm_unavailable: {
    title: 'Модель не ответила',
    description: 'Ответ собран без неё. Всё, что сервер успел сделать за этот ход, показано ниже.',
  },
  time_limit: {
    title: 'Ход остановлен по времени',
    description: 'Сервер прервал ответ по лимиту времени. Всё, что он успел сделать, показано ниже.',
  },
}

export interface QuickRepliesProps {
  reply: ReplyForQuickReplies
  courses: readonly CourseInfo[]
  isBusy: boolean
  onSend: (text: string) => void
}

/** Buttons that answer the server's question; each sends exactly its text. */
export function QuickReplies({ reply, courses, isBusy, onSend }: QuickRepliesProps) {
  const theme = useTheme()
  const options = quickReplies(reply, courses)
  if (!options.length) return null
  return (
    <View accessibilityLabel="Быстрый ответ" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
      {options.map(option => (
        <Button key={option.text} label={option.text} variant="secondary" disabled={isBusy} onPress={() => onSend(option.text)} />
      ))}
    </View>
  )
}

/** The chip that marks a turn answered without the model; the server's text says it in words. */
function OfflineChip() {
  const theme = useTheme()
  return (
    <View
      accessible
      accessibilityLabel="Без модели"
      accessibilityHint="Ответ собран без языковой модели"
      testID="offline-chip"
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: theme.space.sm,
        paddingVertical: theme.space.xxs,
        borderRadius: theme.radius.pill,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.hairline,
      }}>
      <AppText variant="caption" tone="graphite">
        Без модели
      </AppText>
    </View>
  )
}

export interface ChatReplyProps {
  reply: AgentReply
  replyKey: string
  /** Arrived in this session: the line of the turn appears node by node, the stamp presses in. */
  isFresh: boolean
  /** The last reply of the conversation: only it offers quick replies. */
  isLatest: boolean
  courses: readonly CourseInfo[]
  isBusy: boolean
  onSend: (text: string) => void
  onOpen: (item: ChatSheetItem) => void
}

export function ChatReply({ reply, replyKey, isFresh, isLatest, courses, isBusy, onSend, onOpen }: ChatReplyProps) {
  const theme = useTheme()
  const notice = STATUS_NOTICES[reply.status]
  const review = reply.review ?? null
  // The review's draft has its own card: the review opens it with the criteria.
  const drafts = replyDrafts(reply).filter(entry => entry.id !== review?.draft_id)
  const fallbackDraftId = !drafts.length && reply.draft_id && reply.draft_id !== review?.draft_id ? reply.draft_id : null
  // The preview card shows the text to be published; the reply does not repeat it above.
  // The rows below list the sources; the text's own «Источники:» block would repeat them.
  const text = withoutSourcesBlock(reply.preview ? withoutPreviewBody(reply.text, reply.preview.body) : reply.text, reply.sources)
  const openSources = (index: number) =>
    onOpen({ kind: 'sources', title: 'Источники ответа', sources: reply.sources, selected: reply.sources[index].anchor })

  return (
    <View style={{ gap: theme.space.md }}>
      <ReplyText text={text} sources={reply.sources} onOpenSource={openSources} />
      {reply.sources.length ? (
        <View style={{ gap: theme.space.xxs }}>
          <AppText variant="caption" tone="graphite" accessibilityRole="header">
            Источники
          </AppText>
          <View accessibilityLabel="Источники ответа" accessibilityRole="list">
            {reply.sources.map((source, index) => (
              <Pressable
                key={source.anchor}
                accessibilityRole="button"
                accessibilityLabel={`[${index + 1}] ${source.title}`}
                accessibilityHint="Открывает фрагмент источника"
                onPress={() => openSources(index)}
                style={({ pressed }) => ({
                  minHeight: theme.touchTarget,
                  justifyContent: 'center',
                  paddingVertical: theme.space.xs,
                  paddingHorizontal: theme.space.sm,
                  marginHorizontal: -theme.space.sm,
                  borderRadius: theme.radius.control,
                  backgroundColor: pressed ? theme.colors.surfacePressed : undefined,
                })}>
                <AppText variant="label" tone="blue">{`[${index + 1}] ${source.title}`}</AppText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {notice ? <Notice tone="pending" title={notice.title} description={notice.description} testID="status-notice" /> : null}
      {reply.offline || reply.trace.length ? (
        <View style={{ gap: theme.space.sm }}>
          {reply.offline ? <OfflineChip /> : null}
          <TurnLine
            trace={reply.trace}
            replyKey={replyKey}
            isFresh={isFresh}
            onOpenStep={step =>
              onOpen(
                step.sources.length && !step.detail_code
                  ? { kind: 'sources', title: `${toolLabel(step.tool)}: источники шага`, sources: step.sources, selected: step.sources[0].anchor }
                  : { kind: 'step', step },
              )
            }
          />
        </View>
      ) : null}
      {drafts.map(entry => (
        <DraftCard key={entry.id} draft={entry} />
      ))}
      {fallbackDraftId ? <DraftCard draftId={fallbackDraftId} /> : null}
      {reply.files.length ? <FilesCard files={reply.files} /> : null}
      {review ? <ReviewCard review={review} /> : null}
      {reply.preview ? <ChatPreviewCard preview={reply.preview} conversationId={reply.conversation_id} turnKey={replyKey} /> : null}
      {reply.publication ? <PublicationCard publication={reply.publication} isFresh={isFresh} /> : null}
      {isLatest ? <QuickReplies reply={reply} courses={courses} isBusy={isBusy} onSend={onSend} /> : null}
    </View>
  )
}
