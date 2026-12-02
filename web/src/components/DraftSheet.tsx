// A draft as a printed sheet: the reading view, the editor (title, text, group, deadline), the
// version badge, the list of versions with any older one readable, and the publication flow.
// Used on the draft page and, in the conversation, in the side panel (`layout="panel"`).
// The parts live in ./draft/: DraftEditor, Versions, DraftPublication.
import { useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Token } from '@astryxdesign/core/Token'
import { useAnnounce } from '@astryxdesign/core/hooks'
import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../api/client'
import { useDraft, useDraftVersions, useHealth, useMe } from '../api/queries'
import type { DraftVersion, SourceRef } from '../api/types'
import { courseTitle } from '../app/courses'
import { formatDayTime, isoOffset } from '../app/format'
import { DRAFT_KIND_LABELS } from '../app/labels'
import { sourceHref } from '../app/links'
import { NARROW_QUERY, PHONE_QUERY, useMediaPreference } from '../motion/useMediaPreference'
import { DraftEditor } from './draft/DraftEditor'
import type { EditState } from './useUnsavedChanges'
import { DraftPublication } from './draft/DraftPublication'
import { Versions } from './draft/Versions'
import { PlainText } from './PlainText'
import { Sheet } from './Sheet'

/** The stand's offset when neither the draft nor the stand time carries one (Asia/Yakutsk). */
const STAND_OFFSET = '+09:00'

export interface DraftSheetProps {
  draftId: string
  /**
   * `page`: on a wide screen the versions stand beside the sheet. `panel`: one column for a side
   * panel about 420 px wide.
   */
  layout?: 'page' | 'panel'
  /** Level of the draft title in the document outline; its sections are one level below. */
  headingLevel?: 2 | 3
  /** Visual size of the draft title, as a heading level; a narrow panel takes 3. */
  titleSize?: 2 | 3
  /** Opens a source of the draft in place (the conversation's desk panel); without it a source links to its material. */
  onOpenSource?: (source: SourceRef) => void
  /** Told whether the editor holds unsaved changes or a save in flight, so a panel around the sheet can ask (or wait) before closing. */
  onEditStateChange?: (state: EditState) => void
}

function DraftReading({
  version,
  headingLevel,
  titleSize,
  isTight,
}: {
  version: DraftVersion
  headingLevel: 2 | 3
  titleSize: 2 | 3
  isTight: boolean
}) {
  return (
    <Sheet padding={isTight ? 4 : 6}>
      <VStack gap={3}>
        <Heading level={titleSize} accessibilityLevel={headingLevel}>
          {version.title}
        </Heading>
        <Text color="secondary">
          {version.group_id ? `Группа ${version.group_id}` : 'Группа не выбрана'}
          {', '}
          {version.deadline ? `срок сдачи ${formatDayTime(version.deadline)}` : 'срок не задан'}
        </Text>
        <PlainText text={version.body} />
      </VStack>
    </Sheet>
  )
}

function Sources({ version, onOpen }: { version: DraftVersion; onOpen?: (source: SourceRef) => void }) {
  if (!version.sources.length) return null
  return (
    <VStack gap={1}>
      <Text weight="medium">Источники</Text>
      {version.sources.map(source => (
        <Text key={source.anchor} type="supporting">
          {onOpen ? (
            <Link onClick={() => onOpen(source)}>{source.title}</Link>
          ) : (
            <Link href={sourceHref(source.anchor)}>{source.title}</Link>
          )}
        </Text>
      ))}
    </VStack>
  )
}

export function DraftSheet({
  draftId,
  layout = 'page',
  headingLevel = 2,
  titleSize = 2,
  onOpenSource,
  onEditStateChange,
}: DraftSheetProps) {
  const draftQuery = useDraft(draftId)
  const versionsQuery = useDraftVersions(draftId)
  const me = useMe()
  const health = useHealth()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const isPhone = useMediaPreference(PHONE_QUERY)
  const announce = useAnnounce()
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [shown, setShown] = useState<number | null>(null)
  const [savedVersion, setSavedVersion] = useState<number | null>(null)
  const isPanel = layout === 'panel'
  const sectionLevel = headingLevel === 2 ? 3 : 4

  if (draftQuery.isPending) {
    return (
      <VStack gap={3} role="status" aria-busy="true" aria-label="Загружаю черновик">
        <Skeleton height={32} />
        <Skeleton height={240} />
      </VStack>
    )
  }
  if (draftQuery.error) {
    const error = draftQuery.error
    if (error instanceof ApiError && error.code === 'draft_not_found') {
      return (
        <EmptyState
          headingLevel={headingLevel}
          icon={<Icon icon={DocumentMagnifyingGlassIcon} size="lg" />}
          title="Черновик не найден"
          description="Возможно, стенд сбросили. Откройте список черновиков."
          actions={<Button label="Все черновики" href="/drafts" />}
        />
      )
    }
    return (
      <Banner
        status="error"
        title="Не удалось загрузить черновик"
        description={error.message}
        endContent={<Button label="Повторить" size="sm" onClick={() => void draftQuery.refetch()} />}
      />
    )
  }

  const draft = draftQuery.data
  const current = draft.current
  const versions = versionsQuery.data?.versions ?? []
  const older = shown !== null && shown !== current.version ? versions.find(v => v.version === shown) : undefined
  const course = me.data?.courses.find(c => c.id === draft.course_id)
  const offset = (current.deadline && isoOffset(current.deadline)) || (health.data && isoOffset(health.data.now)) || STAND_OFFSET

  const showCurrent = () => {
    setShown(null)
    setSavedVersion(null)
    void draftQuery.refetch()
    void versionsQuery.refetch()
  }

  const savedText = savedVersion === null ? null : savedVersion === current.version ? `Сохранено, версия ${savedVersion}` : 'Сохранено'

  const main = (
    <VStack gap={4}>
      <HStack gap={2} wrap="wrap" vAlign="center">
        <Text weight="medium">{DRAFT_KIND_LABELS[draft.kind]}</Text>
        <Token label={`Версия ${current.version}`} size="sm" color="blue" data-token="version" />
        <Text color="secondary">{courseTitle(me.data?.courses ?? [], draft.course_id)}</Text>
        <StackItem size="fill" />
        {savedText && mode === 'read' && <Text color="secondary">{savedText}</Text>}
        {mode === 'read' && !older && <Button label="Изменить" size="sm" onClick={() => setMode('edit')} />}
      </HStack>
      {older && (
        <Banner
          status="info"
          title={`Вы читаете версию ${older.version}. Текущая — версия ${current.version}.`}
          endContent={<Button label="Вернуться к текущей" size="sm" onClick={() => setShown(null)} />}
        />
      )}
      {mode === 'edit' ? (
        <DraftEditor
          draft={draft}
          groups={course?.groups ?? []}
          offset={offset}
          onSaved={saved => {
            setSavedVersion(saved.current.version)
            setMode('read')
            announce(
              saved.current.version !== current.version ? `Сохранено, версия ${saved.current.version}` : 'Сохранено',
              'polite',
            )
          }}
          onClose={() => setMode('read')}
          onEditStateChange={onEditStateChange}
        />
      ) : (
        <DraftReading version={older ?? current} headingLevel={headingLevel} titleSize={titleSize} isTight={isPanel || isPhone} />
      )}
      {mode === 'read' && <Sources version={older ?? current} onOpen={onOpenSource} />}
      {mode === 'read' && !older && (
        // Not keyed by version: after a refusal the draft reloads with a newer version, and the
        // refusal must stay on screen until the teacher asks for the current version. An edit
        // unmounts this part, so a preview of the old text never survives a save.
        <DraftPublication
          draft={draft}
          canPublish={course ? course.can_publish : null}
          courseTitle={courseTitle(me.data?.courses ?? [], draft.course_id)}
          isPanel={isPanel}
          headingLevel={sectionLevel}
          onShowCurrent={showCurrent}
        />
      )}
    </VStack>
  )

  const versionList = versionsQuery.error ? (
    <Text color="secondary">Версии не загрузились: {versionsQuery.error.message}</Text>
  ) : versions.length ? (
    <Versions
      versions={versions}
      currentVersion={current.version}
      shownVersion={older?.version ?? current.version}
      headingLevel={sectionLevel}
      isDisabled={mode === 'edit'}
      onShow={version => {
        setShown(version === current.version ? null : version)
      }}
    />
  ) : null

  if (isPanel || isNarrow) {
    return (
      <VStack gap={6}>
        {main}
        {versionList}
      </VStack>
    )
  }
  return (
    <HStack gap={8} vAlign="start">
      <StackItem size="fill">{main}</StackItem>
      <StackItem>
        <VStack width={240}>{versionList}</VStack>
      </StackItem>
    </HStack>
  )
}
