// The desk panel beside the conversation (the `ai-chat` template's artifact panel): the fragment
// of a source, a draft as a sheet with its editor and publication, or a review with its criteria.
// What it shows is chosen by the page; this file draws one item.
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Link } from '@astryxdesign/core/Link'
import { List, ListItem } from '@astryxdesign/core/List'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { ApiError } from '../../api/client'
import { useSource } from '../../api/queries'
import type { SourceRef } from '../../api/types'
import type { DeskItem } from './deskItem'
import { sourceHref } from '../../app/links'
import { DraftSheet } from '../../components/DraftSheet'
import { Sheet } from '../../components/Sheet'
import type { EditState } from '../../components/useUnsavedChanges'
import { ReviewTable } from './cards'

export function SourceFragment({ anchor }: { anchor: string }) {
  const source = useSource(anchor)
  if (source.isPending) {
    return (
      <VStack gap={3} role="status" aria-busy="true" aria-label="Загружаю фрагмент источника">
        <Skeleton height={28} />
        <Skeleton height={160} />
      </VStack>
    )
  }
  if (source.error) {
    const error = source.error
    // With the materials switched off the server says so in one sentence; that sentence is the fragment's place.
    const isUnavailable = error instanceof ApiError && error.code === 'source_unavailable'
    return (
      <Banner
        status={isUnavailable ? 'warning' : 'error'}
        title={isUnavailable ? error.message : 'Фрагмент не загрузился'}
        description={isUnavailable ? undefined : error.message}
        endContent={
          <Button label="Повторить" size="sm" isLoading={source.isFetching} onClick={() => void source.refetch()} />
        }
      />
    )
  }
  const section = source.data
  return (
    <VStack gap={3}>
      <Sheet padding={4}>
        <VStack gap={3}>
          <VStack gap={0.5}>
            <Text type="supporting" color="secondary" wordBreak="break-word">
              {section.document_title}
            </Text>
            <Heading level={3} accessibilityLevel={2}>
              {section.section_title}
            </Heading>
          </VStack>
          <Markdown headingLevelStart={3} contentWidth="100%">
            {section.text}
          </Markdown>
        </VStack>
      </Sheet>
      <Text type="supporting">
        <Link href={sourceHref(section.anchor)}>Открыть документ в материалах</Link>
      </Text>
    </VStack>
  )
}

function SourcesView({ item, onSelect }: { item: Extract<DeskItem, { kind: 'sources' }>; onSelect: (anchor: string) => void }) {
  return (
    <VStack gap={4}>
      {item.sources.length > 1 && (
        <List edge="flush" density="compact" header={<Text weight="medium">Источники</Text>}>
          {item.sources.map((source, index) => (
            <ListItem
              key={source.anchor}
              label={<Text wordBreak="break-word">{`[${index + 1}] ${source.title}`}</Text>}
              isSelected={source.anchor === item.selected}
              onClick={() => onSelect(source.anchor)}
            />
          ))}
        </List>
      )}
      <SourceFragment anchor={item.selected} />
    </VStack>
  )
}

export interface DeskContentProps {
  item: DeskItem
  /** Shows another item (a source of the draft, another source of the list); the page guards unsaved edits. */
  onShow: (item: DeskItem) => void
  onEditStateChange: (state: EditState) => void
}

export function DeskContent({ item, onShow, onEditStateChange }: DeskContentProps) {
  const openDraftSource = (source: SourceRef) =>
    onShow({ kind: 'sources', title: 'Источник черновика', sources: [source], selected: source.anchor })

  switch (item.kind) {
    case 'sources':
      return <SourcesView item={item} onSelect={anchor => onShow({ ...item, selected: anchor })} />
    case 'draft':
      return (
        <DraftSheet
          key={item.draftId}
          draftId={item.draftId}
          layout="panel"
          headingLevel={2}
          titleSize={3}
          onOpenSource={openDraftSource}
          onEditStateChange={onEditStateChange}
        />
      )
    case 'review':
      return (
        <VStack gap={6}>
          <VStack gap={2}>
            <Heading level={3} accessibilityLevel={2}>
              Критерии
            </Heading>
            <ReviewTable review={item.review} isDetailed />
          </VStack>
          <DraftSheet
            key={item.review.draft_id}
            draftId={item.review.draft_id}
            layout="panel"
            headingLevel={2}
            titleSize={3}
            onOpenSource={openDraftSource}
            onEditStateChange={onEditStateChange}
          />
        </VStack>
      )
  }
}
