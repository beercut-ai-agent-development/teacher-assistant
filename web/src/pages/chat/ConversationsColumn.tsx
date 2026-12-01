// Earlier conversations of the teacher, newest first as the server lists them, with «Новый
// разговор». A column beside the conversation on a wide screen, a drawer on a narrow one.
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { List, ListItem } from '@astryxdesign/core/List'
import { VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { PlusIcon } from '@heroicons/react/24/outline'
import { useConversations } from '../../api/queries'
import { formatDayTime, plural } from '../../app/format'
import { LoadFailed, LoadingRows } from '../../components/states'

export interface ConversationsColumnProps {
  currentId: string | null
  /** Called before leaving for another conversation (e.g. to close a drawer). */
  onNavigate?: () => void
}

export function ConversationsColumn({ currentId, onNavigate }: ConversationsColumnProps) {
  const conversations = useConversations()
  let list
  if (conversations.isPending) list = <LoadingRows label="Загружаю разговоры" rows={3} padding={0} />
  else if (conversations.error)
    list = (
      <LoadFailed title="Разговоры не загрузились" error={conversations.error} onRetry={() => void conversations.refetch()} padding={0} />
    )
  else if (!conversations.data.conversations.length)
    list = (
      <Text type="supporting" color="secondary">
        Здесь появятся ваши разговоры.
      </Text>
    )
  else
    list = (
      <List edge="flush" density="compact">
        {conversations.data.conversations.map(conversation => (
          <ListItem
            key={conversation.id}
            href={`/c/${encodeURIComponent(conversation.id)}`}
            isSelected={conversation.id === currentId}
            onClick={onNavigate}
            label={
              <Text maxLines={2} wordBreak="break-word">
                {conversation.title || 'Без названия'}
              </Text>
            }
            description={
              <Text type="supporting" color="secondary">
                {formatDayTime(conversation.created_at)}, {conversation.messages}{' '}
                {plural(conversation.messages, ['сообщение', 'сообщения', 'сообщений'])}
              </Text>
            }
          />
        ))}
      </List>
    )
  return (
    <VStack gap={3} padding={3} as="nav" aria-label="Разговоры">
      <Heading level={4} accessibilityLevel={2}>
        Разговоры
      </Heading>
      <Button label="Новый разговор" href="/" icon={<Icon icon={PlusIcon} size="sm" />} width="100%" onClick={onNavigate} />
      {list}
    </VStack>
  )
}
