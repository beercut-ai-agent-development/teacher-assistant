// The conversation's header: its title cut to one line, the course, «Разговоры» and «Новый разговор».
// The stand's clock lives in the navigation only.
import { Button } from '@astryxdesign/core/Button'
import { Selector, SelectorOption } from '@astryxdesign/core/Selector'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { ChatBubbleLeftRightIcon, ClipboardDocumentListIcon, PlusIcon } from '@heroicons/react/24/outline'

import type { CourseInfo } from '../../api/types'

export interface ChatHeaderProps {
  /** The conversation's title; null on the empty conversation, where the hero speaks instead. */
  title: string | null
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

/** The course a message is answered in: a default the teacher's own words may override. */
function CourseSelect({ courses, courseId, onCourse }: Pick<ChatHeaderProps, 'courses' | 'courseId' | 'onCourse'>) {
  return (
    <Selector
      controlClassName="reload-toolbar-select reload-course-select"
      label="Курс"
      isLabelHidden
      size="sm"
      variant="secondary"
      indicatorPosition="start"
      startIcon={ClipboardDocumentListIcon}
      value={courseId ?? 'auto'}
      options={[{ value: 'auto', label: 'По сообщению' }, ...courses.map(course => ({ value: course.id, label: course.title }))]}
      renderValue={option => <SelectorOption label={`Курс: ${option.value === 'auto' ? 'по сообщению' : option.label}`} />}
      onChange={value => onCourse(!value || value === 'auto' ? null : value)}
    />
  )
}

export function ChatHeader({
  title, courses, courseId, onCourse,
  isColumnWide,
  isColumnShown,
  onToggleConversations,
  hasNewConversation,
  isCompact,
}: ChatHeaderProps) {
  const course = courses.length > 0 ? <CourseSelect courses={courses} courseId={courseId} onCourse={onCourse} /> : null
  return (
    <VStack className="reload-chat-header-frame" data-has-title={title ? '' : undefined}>
      <HStack className="reload-chat-header" gap={2} vAlign="center" paddingInline={3} paddingBlock={2} role="toolbar" aria-label="Разговор">
        <StackItem size="fill">
          {title ? (
            <Text weight="medium" maxLines={1}>
              {title}
            </Text>
          ) : null}
        </StackItem>
        {!isCompact && course}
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
      {isCompact && course && (
        // In a narrow column the course has a row of its own, so its name stays readable.
        <HStack paddingInline={3} paddingBlockEnd={2}>
          {course}
        </HStack>
      )}
    </VStack>
  )
}
