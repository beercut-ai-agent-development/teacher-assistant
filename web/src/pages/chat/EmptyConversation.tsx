// An empty conversation: the assistant as the hero orb, the question, the composer with quick
// requests, and three things the assistant prepares. A quick request or a card puts its prompt
// into the composer; nothing is sent until the teacher sends it.
import type { ReactNode } from 'react'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { Button } from '@astryxdesign/core/Button'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { BookOpenIcon, CalendarDaysIcon, ClipboardDocumentListIcon, DocumentTextIcon, MegaphoneIcon, PresentationChartBarIcon } from '@heroicons/react/24/outline'
import { useThemeMode } from '../../app/theme-mode'
import { usePrefersReducedMotion } from '../../motion/useMediaPreference'
import BlurText from '../../reactbits/BlurText/BlurText'
import SpotlightCard from '../../reactbits/SpotlightCard/SpotlightCard'
import { AssistantOrb } from './AssistantOrb'
import { SUGGESTIONS } from './suggestions'

const HEADLINE = 'Чем помочь сегодня?'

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

/** The spotlight's own surface and border, from the palette (React Bits takes them inline). */
const spotlightFrame = {
  '--rb-spotlight-card-surface': 'var(--reload-glass)',
  '--rb-spotlight-card-border': 'var(--reload-edge)',
  '--rb-spotlight-card-shadow': 'none',
} as React.CSSProperties

export function EmptyConversation({ composer, onSuggestion }: {
  composer: ReactNode
  onSuggestion: (prompt: string) => void
}) {
  const isReduced = usePrefersReducedMotion()
  const { appearance } = useThemeMode()
  return (
    <Layout height="fill" padding={3} content={
      <LayoutContent>
    <VStack className="reload-landing" gap={3}>
      <VStack className="reload-greeting" hAlign="center" gap={3}>
        <AssistantOrb role="hero" />
        <Heading level={1}>{isReduced ? HEADLINE : <BlurText as="span" text={HEADLINE} trigger="load" delay={70} />}</Heading>
        <Text color="secondary">Подготовьте занятие, найдите материал или проверьте работу.</Text>
      </VStack>
      <VStack className="reload-composer-frame" gap={2}>
        <HStack gap={2} wrap="wrap" role="group" aria-label="Быстрые запросы">
          {QUICK.map(({ title, index, icon }) => (
            <Button key={title} label={title} size="sm" variant="secondary" className="reload-prompt"
              icon={<Icon icon={icon} size="sm" />} onClick={() => onSuggestion(SUGGESTIONS[index].prompt)} />
          ))}
        </HStack>
        {composer}
      </VStack>
      <Grid className="reload-actions" columns={{ minWidth: 200 }} gap={2} role="group" aria-label="Что подготовить">
        {ACTIONS.map(({ title, index, icon }) => (
          <SpotlightCard key={title} className="reload-action-light" theme={appearance}
            spotlightColor="var(--reload-focus)" intensity={0.5} borderGlow={0.8} spotlightSize={220} style={spotlightFrame}>
            <ClickableCard label={title} className="reload-action" variant="transparent" padding={3}
              onClick={() => onSuggestion(SUGGESTIONS[index].prompt)}>
              <VStack gap={2}>
                <HStack className="reload-action-icon" hAlign="center" vAlign="center" aria-hidden="true">
                  <Icon icon={icon} size="sm" color="inherit" />
                </HStack>
                <Text weight="semibold">{title}</Text>
                <Text type="supporting" color="secondary">{SUGGESTIONS[index].hint}</Text>
              </VStack>
            </ClickableCard>
          </SpotlightCard>
        ))}
      </Grid>
    </VStack>
      </LayoutContent>
    } />
  )
}
