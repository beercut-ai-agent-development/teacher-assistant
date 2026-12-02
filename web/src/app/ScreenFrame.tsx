// The frame of a screen inside the shell, from the Astryx `blank` and `table` page templates:
// a header with the title and one line about the screen, then the screen's content. Like the chat,
// a screen lies on a sheet of paper inset from the desk, with the brand's light on its top edge.
import type { ReactNode } from 'react'
import { Layout, LayoutContent, LayoutHeader } from '@astryxdesign/core/Layout'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'

export interface ScreenFrameProps {
  title: string
  description: ReactNode
  /** Controls at the end of the title row. */
  actions?: ReactNode
  /** Content under the description inside the header, e.g. tabs and filters. */
  toolbar?: ReactNode
  children?: ReactNode
  /** Padding of the content region; tables run edge to edge with 0. */
  contentPadding?: 0 | 4 | 6
  /** Maximum width of the header and content, centred when the screen is wider (reading screens). */
  contentWidth?: number
}

export function ScreenFrame({
  title,
  description,
  actions,
  toolbar,
  children,
  contentPadding = 6,
  contentWidth,
}: ScreenFrameProps) {
  return (
    <VStack className="reload-screen-frame" height="100%" width="100%">
    <Layout
      className="reload-screen"
      height="fill"
      contentWidth={contentWidth}
      header={
        <LayoutHeader className="reload-screen-header" hasDivider padding={6} paddingBlockEnd={toolbar ? 0 : 6}>
          <VStack gap={4}>
            <HStack wrap="wrap" gap={3} vAlign="center">
              <StackItem size="fill">
                <VStack gap={1}>
                  <Heading level={1}>{title}</Heading>
                  <Text color="secondary">{description}</Text>
                </VStack>
              </StackItem>
              {actions}
            </HStack>
            {toolbar}
          </VStack>
        </LayoutHeader>
      }
      content={<LayoutContent padding={contentPadding}>{children}</LayoutContent>}
    />
    </VStack>
  )
}
