import type { ReactNode } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { BookOpenIcon, CalendarDaysIcon, ClipboardDocumentListIcon, DocumentTextIcon, MegaphoneIcon, PresentationChartBarIcon } from '@heroicons/react/24/outline'
import { AuroraOrb } from './AuroraOrb'
import { SUGGESTIONS } from './suggestions'

const QUICK = [
  { title: 'Пары сегодня', index: 0, icon: CalendarDaysIcon },
  { title: 'Что сдавать по JOIN?', index: 1, icon: BookOpenIcon },
  { title: 'Срок сдачи', index: 3, icon: ClipboardDocumentListIcon },
]

const ACTIONS = [
  { title: 'План и задание', index: 2, icon: DocumentTextIcon },
  { title: 'Слайды по теме', index: 4, icon: PresentationChartBarIcon },
  { title: 'Объявление', index: 5, icon: MegaphoneIcon },
]

export function EmptyConversation({ composer, onSuggestion }: {
  composer: ReactNode
  onSuggestion: (prompt: string) => void
}) {
  return (
    <Layout height="fill" padding={3} content={
      <LayoutContent>
        <VStack className="reload-landing" gap={3}>
          <VStack className="reload-greeting" hAlign="center" gap={3}>
            <AuroraOrb />
            <Heading level={1}>Чем помочь сегодня?</Heading>
            <Text color="secondary">Подготовьте занятие, найдите материал или проверьте работу.</Text>
          </VStack>
          <VStack className="reload-composer-frame" gap={2}>
            <HStack gap={2} wrap="wrap" aria-label="Быстрые запросы">
              {QUICK.map(({ title, index, icon }) => (
                <Button key={title} label={title} size="sm" variant="secondary" className="reload-prompt"
                  aria-label={`Подставить: ${SUGGESTIONS[index].prompt.trim()}`}
                  icon={<Icon icon={icon} size="sm" />} onClick={() => onSuggestion(SUGGESTIONS[index].prompt)} />
              ))}
            </HStack>
            {composer}
          </VStack>
          <Grid className="reload-actions" columns={{ minWidth: 200 }} gap={2}>
            {ACTIONS.map(({ title, index, icon }) => (
              <ClickableCard key={title} label={`Подставить: ${SUGGESTIONS[index].prompt.trim()}`}
                className="reload-action" variant="default" padding={3}
                onClick={() => onSuggestion(SUGGESTIONS[index].prompt)}>
                <VStack gap={2}>
                  <Icon icon={icon} size="sm" />
                  <Text weight="semibold">{title}</Text>
                  <Text type="supporting" color="secondary">{SUGGESTIONS[index].hint}</Text>
                </VStack>
              </ClickableCard>
            ))}
          </Grid>
        </VStack>
      </LayoutContent>
    } />
  )
}
