// A reply of the assistant, in the Design's order: the text with its citations, a note when the
// server answered without the model, a banner when the turn was cut short, the line of the turn,
// the cards (draft, files, review, preview, publication), and quick replies for a question the
// server asked. A stored reply has its text only, and only that is shown.
import { useQueryClient } from '@tanstack/react-query'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { CloudIcon } from '@heroicons/react/24/outline'
import { auditKeys, sessionKeys } from '../../api/queries'
import type { AgentReply, CourseInfo } from '../../api/types'
import { PreviewCard } from '../../components/PreviewCard'
import { DraftCard, FilesCard, PublicationCard, ReviewCard } from './cards'
import type { DeskItem } from './deskItem'
import { quickReplies, type ReplyForQuickReplies } from './quickReplies'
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
  const queryClient = useQueryClient()
  const banner = STATUS_BANNERS[reply.status]
  const review = reply.review ?? null
  // The review's draft has its own card: the review opens it with the criteria.
  const draftId = reply.draft_id && reply.draft_id !== review?.draft_id ? reply.draft_id : null

  return (
    <VStack gap={4}>
      <ReplyText
        text={reply.text}
        sources={reply.sources}
        onOpenSource={index =>
          onOpen({ kind: 'sources', title: 'Источники ответа', sources: reply.sources, selected: reply.sources[index].anchor })
        }
      />
      {reply.offline && (
        <HStack gap={1.5} vAlign="center">
          <Icon icon={CloudIcon} size="sm" color="secondary" aria-hidden="true" />
          <Text type="supporting" color="secondary">
            Офлайн-режим: ответ собран без языковой модели.
          </Text>
        </HStack>
      )}
      {banner && <Banner status="warning" title={banner.title} description={banner.description} />}
      <TurnLine
        trace={reply.trace}
        replyKey={replyKey}
        isFresh={isFresh}
        onOpenSources={(step, label) => {
          if (step.sources.length)
            onOpen({ kind: 'sources', title: `${label}: источники шага`, sources: step.sources, selected: step.sources[0].anchor })
        }}
      />
      {draftId && <DraftCard draftId={draftId} onOpen={() => onOpen({ kind: 'draft', draftId })} />}
      {reply.files.length > 0 && <FilesCard files={reply.files} />}
      {review && <ReviewCard review={review} onOpen={() => onOpen({ kind: 'review', review })} />}
      {reply.preview && (
        <PreviewCard
          preview={reply.preview}
          isCompact
          headingLevel={4}
          onShowCurrentVersion={id => onOpen({ kind: 'draft', draftId: id })}
          onOutcome={() => {
            void queryClient.invalidateQueries({ queryKey: auditKeys.all })
            void queryClient.invalidateQueries({ queryKey: sessionKeys.modelUsage })
          }}
        />
      )}
      {reply.publication && <PublicationCard publication={reply.publication} />}
      {isLatest && <QuickReplies reply={reply} courses={courses} isBusy={isBusy} onSend={onSend} />}
    </VStack>
  )
}
