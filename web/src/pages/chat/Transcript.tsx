// The transcript: stored messages of the conversation (text only, as the history returns them),
// then the turns of this session with their whole replies, then the message in flight with
// «Составляю ответ…» beside the thinking orb. Every reply of the assistant carries its mark, the
// orb at rest. Built from the `ai-chat` template's ChatMessageList.
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { useEffect, useRef } from 'react'
import { useAnnounce } from '@astryxdesign/core/hooks'
import { ChatMessage, ChatMessageBubble, ChatMessageList, useChatLayoutContext } from '@astryxdesign/core/Chat'
import { Token } from '@astryxdesign/core/Token'
import { PaperClipIcon } from '@heroicons/react/24/outline'
import type { LiveTurn } from '../../api/queries'
import type { CourseInfo, StoredMessage } from '../../api/types'
import { PlainText } from '../../components/PlainText'
import { Text } from '@astryxdesign/core/Text'
import { usePrefersReducedMotion } from '../../motion/useMediaPreference'
import ShinyText from '../../reactbits/ShinyText/ShinyText'
import { AssistantMark, AssistantOrb } from './AssistantOrb'
import type { DeskItem } from './deskItem'
import { QuickReplies, Reply } from './Reply'
import { ReplyText } from './ReplyText'

export interface PendingTurn {
  text: string
  attachmentName: string | null
}

export interface TranscriptProps {
  stored: readonly StoredMessage[]
  live: readonly LiveTurn[]
  pending: PendingTurn | null
  courses: readonly CourseInfo[]
  onOpen: (item: DeskItem) => void
  onSend: (text: string) => void
}

function TeacherMessage({ text, attachmentName }: { text: string; attachmentName: string | null }) {
  return (
    <ChatMessage sender="user">
      {attachmentName && (
        <HStack gap={1} wrap="wrap" hAlign="end">
          <Token label={attachmentName} size="sm" icon={<Icon icon={PaperClipIcon} size="sm" />} description="Прикреплённая работа" />
        </HStack>
      )}
      <ChatMessageBubble>
        <PlainText text={text} />
      </ChatMessageBubble>
    </ChatMessage>
  )
}

const THINKING = 'Составляю ответ…'

/** Who speaks: the assistant's mark (the orb at rest) and its name, above each of its replies. */
function Speaker({ settleKey = null }: { settleKey?: string | null }) {
  return (
    <HStack gap={2} vAlign="center">
      <AssistantMark settleKey={settleKey} />
      <Text className="reload-speaker">Помощник</Text>
    </HStack>
  )
}

/** The assistant at work: the orb where the reply will appear, and what it is doing, said once. */
function Composing() {
  const isReduced = usePrefersReducedMotion()
  const announce = useAnnounce()
  const isAnnounced = useRef(false)
  useEffect(() => {
    if (isAnnounced.current) return
    isAnnounced.current = true
    announce(THINKING, 'polite')
  }, [announce])
  return (
    <ChatMessage sender="assistant">
      <HStack className="reload-thinking" gap={5} vAlign="center">
        <AssistantOrb role="thinking" />
        <Text color="secondary" weight="medium">
          {isReduced ? THINKING : <ShinyText text={THINKING} speed={2.2} color="var(--reload-muted)" shineColor="var(--reload-ink)" />}
        </Text>
      </HStack>
    </ChatMessage>
  )
}

export function Transcript({ stored, live, pending, courses, onOpen, onSend }: TranscriptProps) {
  const isBusy = pending !== null
  // Sending a message brings the conversation to its end, wherever the teacher had scrolled.
  const layout = useChatLayoutContext()
  const sentText = pending?.text ?? null
  useEffect(() => {
    const container = layout?.scrollContainerRef.current
    if (sentText !== null && container) container.scrollTo({ top: container.scrollHeight })
  }, [sentText, layout])
  // A reply that arrives is shown from its start (a preview is read from the top down to its
  // buttons), not from the bottom. Replies already there when the list mounts stay as they are.
  const newestReply = useRef<HTMLElement>(null)
  const shownTurns = useRef(live.length)
  useEffect(() => {
    if (live.length <= shownTurns.current) {
      shownTurns.current = live.length
      return
    }
    // After the layout's own follow-the-bottom scroll has started, so this one wins. The count is
    // taken when the scroll happens, so an effect run twice still scrolls once.
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        shownTurns.current = live.length
        newestReply.current?.scrollIntoView({ block: 'start' })
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [live.length])
  const lastLive = live.length - 1
  const lastStored = stored.length - 1
  return (
    <ChatMessageList density="balanced" isStreaming={isBusy}>
      {stored.map((message, index) =>
        message.role === 'user' ? (
          <TeacherMessage key={`s${index}`} text={message.content} attachmentName={null} />
        ) : (
          <ChatMessage key={`s${index}`} sender="assistant" name={<Speaker />}>
            <ChatMessageBubble variant="ghost" width="100%">
              <VStack gap={4}>
                <ReplyText text={message.content} sources={[]} />
                {index === lastStored && !live.length && !isBusy && (
                  <QuickReplies reply={{ text: message.content }} courses={courses} isBusy={isBusy} onSend={onSend} />
                )}
              </VStack>
            </ChatMessageBubble>
          </ChatMessage>
        ),
      )}
      {live.map((turn, index) => [
        <TeacherMessage key={`${turn.key}-q`} text={turn.text} attachmentName={turn.attachmentName} />,
        <ChatMessage
          key={`${turn.key}-a`}
          sender="assistant"
          name={<Speaker settleKey={index === lastLive ? turn.key : null} />}>
          <ChatMessageBubble variant="ghost" width="100%">
            <VStack ref={index === lastLive ? newestReply : undefined} data-reply="">
            <Reply
              reply={turn.reply}
              replyKey={turn.key}
              isFresh
              isLatest={index === lastLive && !isBusy}
              courses={courses}
              isBusy={isBusy}
              onOpen={onOpen}
              onSend={onSend}
            />
            </VStack>
          </ChatMessageBubble>
        </ChatMessage>,
      ])}
      {pending && <TeacherMessage text={pending.text} attachmentName={pending.attachmentName} />}
      {pending && <Composing />}
    </ChatMessageList>
  )
}
