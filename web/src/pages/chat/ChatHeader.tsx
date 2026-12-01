// The conversation's header: its title cut to one line, «Разговоры» and «Новый разговор».
import { Button } from '@astryxdesign/core/Button'
import { Divider } from '@astryxdesign/core/Divider'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { ChatBubbleLeftRightIcon, PlusIcon } from '@heroicons/react/24/outline'

export interface ChatHeaderProps {
  title: string
  /** The conversations stand in a column (the button hides it) rather than in a drawer. */
  isColumnWide: boolean
  isColumnShown: boolean
  onToggleConversations: () => void
  /** «Новый разговор» is offered in a conversation, not on the empty one. */
  hasNewConversation: boolean
  /** Icon-only buttons when the conversation column is narrow. */
  isCompact: boolean
}

export function ChatHeader({
  title,
  isColumnWide,
  isColumnShown,
  onToggleConversations,
  hasNewConversation,
  isCompact,
}: ChatHeaderProps) {
  return (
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
          onClick={onToggleConversations}
        />
        {hasNewConversation && (
          <Button
            label="Новый разговор"
            variant="ghost"
            size="sm"
            icon={<Icon icon={PlusIcon} size="sm" />}
            isIconOnly={isCompact}
            href="/"
          />
        )}
      </HStack>
      <Divider />
    </VStack>
  )
}
