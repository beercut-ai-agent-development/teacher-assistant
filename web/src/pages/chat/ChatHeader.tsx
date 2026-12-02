// The conversation's header: its title cut to one line, «Разговоры» and «Новый разговор».
import { Button } from '@astryxdesign/core/Button'
import { Selector, SelectorOption } from '@astryxdesign/core/Selector'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { ChatBubbleLeftRightIcon, ClipboardDocumentListIcon, PlusIcon } from '@heroicons/react/24/outline'

import type { CourseInfo } from '../../api/types'
import { StandClock } from '../../app/shell'

export interface ChatHeaderProps {
  title: string
  courses: readonly CourseInfo[]
  courseId: string | null
  onCourse: (id: string | null) => void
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
  title, courses, courseId, onCourse,
  isColumnWide,
  isColumnShown,
  onToggleConversations,
  hasNewConversation,
  isCompact,
}: ChatHeaderProps) {
  return (
    <VStack>
      <HStack className="reload-chat-header" gap={2} vAlign="center" paddingInline={3} paddingBlock={2} role="toolbar" aria-label="Разговор">
        <StackItem size="fill">
          <Text weight="medium" maxLines={1}>
            {title}
          </Text>
        </StackItem>
        {courses.length > 0 && (
          <Selector
            controlClassName="reload-toolbar-select"
            label="Курс"
            isLabelHidden
            size="sm"
            variant="secondary"
            indicatorPosition="start"
            startIcon={ClipboardDocumentListIcon}
            value={courseId ?? 'auto'}
            options={[{ value: 'auto', label: 'Автоматически' },
              ...courses.map(course => ({ value: course.id, label: course.title }))]}
            renderValue={option => <SelectorOption label={option.value === 'auto' ? 'Курс' : option.label} />}
            onChange={value => onCourse(!value || value === 'auto' ? null : value)}
          />
        )}
        {!isCompact && (
          <HStack className="reload-clock"><StandClock /></HStack>
        )}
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
    </VStack>
  )
}
