// A reply of the assistant, in the Design's order: the text with its citations, a note when the
// server answered without the model, a banner when the turn was cut short, the line of the turn,
// the cards (draft, files, review, preview, publication), and quick replies for a question the
// server asked. A stored reply has its text only, and only that is shown.
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Token } from '@astryxdesign/core/Token'
import type { AgentReply, CourseInfo } from '../../api/types'
import { ChatPreviewCard } from './ChatPreviewCard'
import { DraftCard, FilesCard, PublicationCard, ReviewCard } from './cards'
import type { DeskItem } from './deskItem'
import { quickReplies, type ReplyForQuickReplies } from './quickReplies'
import { replyDrafts, withoutPreviewBody } from './replyParts'
import { ReplyText } from './ReplyText'
import { TurnLine } from './TurnLine'

const STATUS_BANNERS: Partial<Record<AgentReply['status'], { title: string; description: string }>> = {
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

export function QuickReplies({ reply, courses, isBusy, onSend }: QuickRepliesProps) {
  const options = quickReplies(reply, courses)
  if (!options.length) return null
  return (
    <HStack gap={2} wrap="wrap" role="group" aria-label="Быстрый ответ">
      {options.map(option => (
        <Button key={option.text} label={option.text} size="sm" isDisabled={isBusy} onClick={() => onSend(option.text)} />
      ))}
    </HStack>
  )
}

export interface ReplyProps {
  reply: AgentReply
  replyKey: string
  /** Arrived in this session: the line of the turn appears node by node. */
  isFresh: boolean
  /** The last reply of the conversation: only it offers quick replies. */
  isLatest: boolean
  courses: readonly CourseInfo[]
  isBusy: boolean
  onOpen: (item: DeskItem) => void
  onSend: (text: string) => void
}

export function Reply({ reply, replyKey, isFresh, isLatest, courses, isBusy, onOpen, onSend }: ReplyProps) {
  const banner = STATUS_BANNERS[reply.status]
  const review = reply.review ?? null
  // The review's draft has its own card: the review opens it with the criteria.
  const drafts = replyDrafts(reply).filter(entry => entry.id !== review?.draft_id)
  const fallbackDraftId = !drafts.length && reply.draft_id && reply.draft_id !== review?.draft_id ? reply.draft_id : null
  // The preview card shows the text to be published; the reply does not repeat it above.
  const text = reply.preview ? withoutPreviewBody(reply.text, reply.preview.body) : reply.text

  return (
    <VStack gap={4}>
      <ReplyText
        text={text}
        sources={reply.sources}
        onOpenSource={index =>
          onOpen({ kind: 'sources', title: 'Источники ответа', sources: reply.sources, selected: reply.sources[index].anchor })
        }
      />
      {banner && <Banner status="warning" title={banner.title} description={banner.description} />}
      {/* A turn with no steps and the model at work (small talk) has nothing to show here:
          the framed band would stand empty under the reply. */}
      {(reply.offline || reply.trace.length > 0) && (
        <VStack gap={2} hAlign="start" className="reload-turn">
          {reply.offline && (
            // The server's text already says it in a sentence; the chip marks the turn.
            <Token label="Без модели" size="sm" description="Ответ собран без языковой модели" data-offline="" />
          )}
          {reply.trace.length > 0 && (
            <VStack width="100%">
              <TurnLine
                trace={reply.trace}
                replyKey={replyKey}
                isFresh={isFresh}
                onOpenSources={(step, label) => {
                  if (step.sources.length)
                    onOpen({ kind: 'sources', title: `${label}: источники шага`, sources: step.sources, selected: step.sources[0].anchor })
                }}
              />
            </VStack>
          )}
        </VStack>
      )}
      {drafts.map(entry => (
        <DraftCard key={entry.id} draft={entry} onOpen={() => onOpen({ kind: 'draft', draftId: entry.id })} />
      ))}
      {fallbackDraftId && (
        <DraftCard draftId={fallbackDraftId} onOpen={() => onOpen({ kind: 'draft', draftId: fallbackDraftId })} />
      )}
      {reply.files.length > 0 && <FilesCard files={reply.files} />}
      {review && <ReviewCard review={review} onOpen={() => onOpen({ kind: 'review', review })} />}
      {reply.preview && (
        <ChatPreviewCard preview={reply.preview} onShowCurrentVersion={id => onOpen({ kind: 'draft', draftId: id })} />
      )}
      {reply.publication && <PublicationCard publication={reply.publication} isFresh={isFresh} />}
      {isLatest && <QuickReplies reply={reply} courses={courses} isBusy={isBusy} onSend={onSend} />}
    </VStack>
  )
}
