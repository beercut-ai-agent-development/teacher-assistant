// A draft as a printed sheet: the reading view, the editor (title, text, group, deadline), the
// version badge, the list of versions with any older one readable, and the publication flow.
// Used on the draft page and, in the conversation, in the side panel (`layout="panel"`).
import { useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { DateTimeInput, type ISODateTimeString } from '@astryxdesign/core/DateTimeInput'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { List, ListItem } from '@astryxdesign/core/List'
import { Selector } from '@astryxdesign/core/Selector'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../api/client'
import { useDraft, useDraftVersions, useHealth, useMe, usePatchDraft, usePreparePreview } from '../api/queries'
import type { Draft, DraftPatch, DraftVersion, Preview } from '../api/types'
import { formatDayTime, fromDateTimeField, isoOffset, toDateTimeField } from '../app/format'
import { DRAFT_KIND_LABELS, isPublishable } from '../app/labels'
import { sourceHref } from '../app/links'
import { NARROW_QUERY, PHONE_QUERY, useMediaPreference } from '../motion/useMediaPreference'
import { PlainText } from './PlainText'
import { PreviewCard } from './PreviewCard'
import { PublicationStepper } from './PublicationStepper'
import { Sheet } from './Sheet'

/** The stand's offset when neither the draft nor the stand time carries one (Asia/Yakutsk). */
const STAND_OFFSET = '+09:00'
const NO_GROUP = 'none'

export interface DraftSheetProps {
  draftId: string
  /**
   * `page`: on a wide screen the versions stand beside the sheet. `panel`: one column for a side
   * panel about 420 px wide.
   */
  layout?: 'page' | 'panel'
  /** Level of the draft title in the document outline. */
  headingLevel?: 2 | 3
}

function DraftMeta({ version }: { version: DraftVersion }) {
  return (
    <Text color="secondary">
      {version.group_id ? `Группа ${version.group_id}` : 'Группа не выбрана'}
      {', '}
      {version.deadline ? `срок сдачи ${formatDayTime(version.deadline)}` : 'срок не задан'}
    </Text>
  )
}

function DraftReading({ version, headingLevel, isPanel }: { version: DraftVersion; headingLevel: 2 | 3; isPanel: boolean }) {
  return (
    <Sheet padding={isPanel ? 4 : 6}>
      <VStack gap={3}>
        <Heading level={headingLevel}>{version.title}</Heading>
        <DraftMeta version={version} />
        <PlainText text={version.body} />
      </VStack>
    </Sheet>
  )
}

function Sources({ version }: { version: DraftVersion }) {
  if (!version.sources.length) return null
  return (
    <VStack gap={1}>
      <Text weight="medium">Источники</Text>
      {version.sources.map(source => (
        <Text key={source.anchor} type="supporting">
          <Link href={sourceHref(source.anchor)}>{source.title}</Link>
        </Text>
      ))}
    </VStack>
  )
}

interface EditorProps {
  draft: Draft
  groups: string[]
  offset: string
  onSaved: (draft: Draft) => void
  onClose: () => void
}

function DraftEditor({ draft, groups, offset, onSaved, onClose }: EditorProps) {
  const current = draft.current
  const [title, setTitle] = useState(current.title)
  const [body, setBody] = useState(current.body)
  const [group, setGroup] = useState<string | null>(current.group_id)
  const [deadline, setDeadline] = useState<string | null>(current.deadline)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const patch = usePatchDraft(draft.id)

  const groupOptions = [
    ...(current.group_id === null ? [{ value: NO_GROUP, label: 'Не выбрана' }] : []),
    ...[...new Set([...groups, ...(current.group_id ? [current.group_id] : [])])].map(g => ({ value: g, label: g })),
  ]

  const changes = (): DraftPatch => {
    const next: DraftPatch = {}
    if (title !== current.title) next.title = title
    if (body !== current.body) next.body = body
    if (group !== current.group_id) next.group_id = group
    if (deadline !== current.deadline) next.deadline = deadline
    return next
  }

  const save = () => {
    const next = changes()
    if (!Object.keys(next).length) {
      onClose()
      return
    }
    if (next.title !== undefined && !next.title?.trim()) {
      setFieldErrors({ title: 'Заголовок не может быть пустым.' })
      return
    }
    setFieldErrors({})
    setFormError(null)
    patch.mutate(next, {
      onSuccess: saved => onSaved(saved),
      onError: error => {
        const field = error instanceof ApiError ? error.details.field : undefined
        if (typeof field === 'string' && ['title', 'body', 'group_id', 'deadline'].includes(field)) {
          setFieldErrors({ [field]: error.message })
        } else {
          setFormError(error.message)
        }
      },
    })
  }

  const status = (field: string) => (fieldErrors[field] ? { type: 'error' as const, message: fieldErrors[field] } : undefined)

  return (
    <VStack gap={4}>
      <TextInput label="Заголовок" value={title} onChange={setTitle} status={status('title')} width="100%" />
      <TextArea label="Текст" value={body} onChange={setBody} rows={14} status={status('body')} width="100%" />
      <HStack gap={4} wrap="wrap" vAlign="end">
        <Selector
          label="Группа"
          options={groupOptions}
          value={group ?? NO_GROUP}
          onChange={value => setGroup(value && value !== NO_GROUP ? value : null)}
          status={status('group_id')}
          width={200}
        />
        <HStack gap={2} vAlign="end" wrap="wrap">
          <DateTimeInput
            label="Срок сдачи"
            description="Время стенда"
            value={toDateTimeField(deadline) as ISODateTimeString | undefined}
            onChange={value => setDeadline(value ? fromDateTimeField(value, offset) : null)}
            hourFormat="24h"
            weekStartsOn="mon"
            status={status('deadline')}
          />
          <Button label="Убрать срок" variant="ghost" isDisabled={deadline === null} onClick={() => setDeadline(null)} />
        </HStack>
      </HStack>
      {deadline === null && <Text color="secondary">Срок не задан</Text>}
      {formError && <Banner status="error" title="Не сохранено" description={formError} />}
      <HStack gap={2} wrap="wrap">
        <Button label="Сохранить" variant="primary" isLoading={patch.isPending} onClick={save} />
        <Button label="Отменить правку" isDisabled={patch.isPending} onClick={onClose} />
      </HStack>
    </VStack>
  )
}

function Versions({
  versions,
  currentVersion,
  shownVersion,
  onShow,
}: {
  versions: DraftVersion[]
  currentVersion: number
  shownVersion: number
  onShow: (version: number) => void
}) {
  return (
    <List header={<Heading level={3}>Версии</Heading>} density="compact" edge="flush">
      {versions.map(version => (
        <ListItem
          key={version.version}
          itemKey={version.version}
          label={`Версия ${version.version}`}
          description={
            <Text type="supporting" color="secondary">
              {formatDayTime(version.created_at)}
              {version.version === currentVersion ? ', текущая' : ''}
            </Text>
          }
          isSelected={version.version === shownVersion}
          onClick={() => onShow(version.version)}
        />
      ))}
    </List>
  )
}

const NOT_PUBLISHED: Partial<Record<Draft['kind'], string>> = {
  feedback: 'Отзывы на работы не публикуются: отзыв остаётся у преподавателя.',
  lesson_plan: 'Планы занятий не публикуются: план остаётся у преподавателя.',
}

function DraftPublication({
  draft,
  canPublish,
  courseTitle,
  isPanel,
  onShowCurrent,
}: {
  draft: Draft
  canPublish: boolean | null
  courseTitle: string
  isPanel: boolean
  onShowCurrent: () => void
}) {
  const prepare = usePreparePreview(draft.id)
  const [preview, setPreview] = useState<Preview | null>(null)

  const notPublished = NOT_PUBLISHED[draft.kind]
  let content
  if (!isPublishable(draft.kind)) {
    content = <Text color="secondary">{notPublished ?? 'Этот черновик не публикуется.'}</Text>
  } else if (canPublish === false) {
    content = <Text color="secondary">{`У вашей роли нет права публиковать в курсе «${courseTitle}».`}</Text>
  } else if (preview) {
    content = (
      <PreviewCard
        key={preview.id}
        preview={preview}
        isCompact={isPanel}
        headingLevel={4}
        onShowCurrentVersion={() => {
          setPreview(null)
          onShowCurrent()
        }}
      />
    )
  } else {
    const error = prepare.error
    content = (
      <VStack gap={3}>
        <PublicationStepper stage={prepare.isPending ? 'preview' : 'draft'} isCompact={isPanel} />
        <Text color="secondary">
          Сервер проверит группу и срок и покажет, что увидят студенты. До подтверждения ничего не публикуется.
        </Text>
        {error && (
          <Banner
            status="error"
            title="Предпросмотр не подготовлен"
            description={error.message}
            endContent={
              error instanceof ApiError && error.code === 'already_published' ? (
                <Link href="/publications">Открыть журнал публикаций</Link>
              ) : undefined
            }
          />
        )}
        <HStack>
          <Button
            label="Подготовить публикацию"
            variant="primary"
            isLoading={prepare.isPending}
            onClick={() => prepare.mutate(undefined, { onSuccess: setPreview })}
          />
        </HStack>
      </VStack>
    )
  }

  return (
    <VStack gap={3}>
      <Heading level={3}>Публикация</Heading>
      {content}
    </VStack>
  )
}

export function DraftSheet({ draftId, layout = 'page', headingLevel = 2 }: DraftSheetProps) {
  const draftQuery = useDraft(draftId)
  const versionsQuery = useDraftVersions(draftId)
  const me = useMe()
  const health = useHealth()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const isPhone = useMediaPreference(PHONE_QUERY)
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [shown, setShown] = useState<number | null>(null)
  const [savedVersion, setSavedVersion] = useState<number | null>(null)
  const isPanel = layout === 'panel'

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
          headingLevel={2}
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

  const header = (
    <HStack gap={2} wrap="wrap" vAlign="center">
      <Text weight="medium">{DRAFT_KIND_LABELS[draft.kind]}</Text>
      <Token label={`Версия ${current.version}`} size="sm" color="blue" data-token="version" />
      <Text color="secondary">{course?.title ?? draft.course_id}</Text>
      <StackItem size="fill" />
      {savedVersion !== null && mode === 'read' && (
        <HStack role="status">
          <Text color="secondary">
            {savedVersion === current.version ? `Сохранено, версия ${savedVersion}` : 'Сохранено'}
          </Text>
        </HStack>
      )}
      {mode === 'read' && !older && <Button label="Изменить" size="sm" onClick={() => setMode('edit')} />}
    </HStack>
  )

  const main = (
    <VStack gap={4}>
      {header}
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
          }}
          onClose={() => setMode('read')}
        />
      ) : (
        <DraftReading version={older ?? current} headingLevel={headingLevel} isPanel={isPanel || isPhone} />
      )}
      {mode === 'read' && <Sources version={older ?? current} />}
      {mode === 'read' && !older && (
        // Not keyed by version: after a refusal the draft reloads with a newer version, and the
        // refusal must stay on screen until the teacher asks for the current version.
        <DraftPublication
          draft={draft}
          canPublish={course ? course.can_publish : null}
          courseTitle={course?.title ?? draft.course_id}
          isPanel={isPanel}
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
      onShow={version => {
        setMode('read')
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
