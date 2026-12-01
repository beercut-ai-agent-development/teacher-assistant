// The empty conversation, from the Astryx `ai-chat-landing` template: a greeting, the composer
// in the middle of the page, and the scenario phrases as suggestions. A suggestion fills the
// composer; the teacher sends it (the last one needs its text completed).
import type { ReactNode } from 'react'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { SUGGESTIONS } from './suggestions'

export interface EmptyConversationProps {
  teacherName: string | null
  composer: ReactNode
  onSuggestion: (prompt: string) => void
}

export function EmptyConversation({ teacherName, composer, onSuggestion }: EmptyConversationProps) {
  return (
    <Layout
      height="fill"
      contentWidth={720}
      padding={6}
      content={
        <LayoutContent>
          {/* Fills the content area so the greeting and the composer stay vertically centred. */}
          <VStack gap={8} vAlign="center" minHeight="100%">
            <VStack gap={1}>
              {teacherName && (
                <Text type="large" color="secondary">
                  Здравствуйте, {teacherName}
                </Text>
              )}
              <Heading level={1}>Чем помочь сегодня?</Heading>
            </VStack>
            {composer}
            <VStack gap={3}>
              <Heading level={4} accessibilityLevel={2}>
                Можно начать с этого
              </Heading>
              <Grid columns={{ minWidth: 240 }} gap={3}>
                {SUGGESTIONS.map(suggestion => (
                  <ClickableCard
                    key={suggestion.prompt}
                    label={`Подставить: ${suggestion.prompt.trim()}`}
                    variant="default"
                    padding={3}
                    onClick={() => onSuggestion(suggestion.prompt)}>
                    <VStack gap={0.5}>
                      <Text weight="medium">{suggestion.prompt.trim()}</Text>
                      <Text type="supporting" color="secondary">
                        {suggestion.hint}
                      </Text>
                    </VStack>
                  </ClickableCard>
                ))}
              </Grid>
            </VStack>
          </VStack>
        </LayoutContent>
      }
    />
  )
}
