// «Черновики»: the table of drafts (Astryx `table` template) and, at /drafts/:id, one draft as a
// sheet with its editor, versions and publication (Astryx `detail-page` template: a header over a
// reading column with the versions beside it).
import { useMemo, useState } from 'react'
import { useParams } from 'react-router'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { VStack } from '@astryxdesign/core/Stack'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { DocumentTextIcon } from '@heroicons/react/24/outline'
import { useDrafts, useMe } from '../../api/queries'
import type { CourseInfo, Draft, DraftKind } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatDayTime, plural } from '../../app/format'
import { DRAFT_KIND_LABELS } from '../../app/labels'
import { DraftSheet } from '../../components/DraftSheet'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'

type DraftRow = Draft & Record<string, unknown>
type KindFilter = DraftKind | 'all'

const FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'assignment', label: 'Задания' },
  { value: 'announcement', label: 'Объявления' },
  { value: 'lesson_plan', label: 'Планы занятий' },
  { value: 'feedback', label: 'Отзывы' },
]
const PANEL_ID = 'drafts-kind-panel'

function courseTitle(courses: CourseInfo[], id: string) {
  return courses.find(course => course.id === id)?.title ?? id
}

function TitleCell({ draft }: { draft: Draft }) {
  return (
    <VStack gap={0.5}>
      <Link href={`/drafts/${encodeURIComponent(draft.id)}`} weight="medium">
        {draft.current.title}
      </Link>
      <Text type="supporting" color="secondary">
        {DRAFT_KIND_LABELS[draft.kind]}
      </Text>
    </VStack>
  )
}

function columns(courses: CourseInfo[], isNarrow: boolean): TableColumn<DraftRow>[] {
  const where = (draft: Draft) =>
    `${courseTitle(courses, draft.course_id)}${draft.current.group_id ? `, ${draft.current.group_id}` : ''}`
  if (isNarrow) {
    return [
      {
        key: 'title',
        header: 'Черновик',
        width: proportional(1),
        renderCell: draft => (
          <VStack gap={0.5}>
            <TitleCell draft={draft} />
            <Text type="supporting" color="secondary">
              {where(draft)}, версия {draft.current.version}
              {draft.current.deadline ? `, срок ${formatDayTime(draft.current.deadline)}` : ''}
            </Text>
          </VStack>
        ),
      },
    ]
  }
  return [
    { key: 'title', header: 'Черновик', width: proportional(3), renderCell: draft => <TitleCell draft={draft} /> },
    { key: 'course_id', header: 'Курс и группа', width: proportional(2), renderCell: draft => <Text>{where(draft)}</Text> },
    {
      key: 'deadline',
      header: 'Срок сдачи',
      width: pixel(170),
      renderCell: draft => (
        <Text color={draft.current.deadline ? 'primary' : 'secondary'} hasTabularNumbers>
          {draft.current.deadline ? formatDayTime(draft.current.deadline) : 'не задан'}
        </Text>
      ),
    },
    { key: 'version', header: 'Версия', width: pixel(96), renderCell: draft => <Text hasTabularNumbers>{draft.current.version}</Text> },
    {
      key: 'updated_at',
      header: 'Изменён',
      width: pixel(170),
      renderCell: draft => <Text hasTabularNumbers color="secondary">{formatDayTime(draft.updated_at)}</Text>,
    },
  ]
}

function DraftList() {
  const [filter, setFilter] = useState<KindFilter>('all')
  const drafts = useDrafts(filter === 'all' ? null : filter)
  const me = useMe()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const rows = useMemo(() => (drafts.data?.drafts ?? []) as DraftRow[], [drafts.data])
  const count = rows.length

  let content
  if (drafts.isPending) {
    content = (
      <VStack gap={3} padding={6} role="status" aria-busy="true" aria-label="Загружаю черновики">
        <Skeleton height={48} />
        <Skeleton height={48} />
        <Skeleton height={48} />
      </VStack>
    )
  } else if (drafts.error) {
    content = (
      <VStack padding={6}>
        <Banner
          status="error"
          title="Не удалось загрузить черновики"
          description={drafts.error.message}
          endContent={<Button label="Повторить" size="sm" onClick={() => void drafts.refetch()} />}
        />
      </VStack>
    )
  } else {
    content = (
      <VStack paddingInline={4}>
        <Table<DraftRow>
          data={rows}
          columns={columns(me.data?.courses ?? [], isNarrow)}
          idKey="id"
          density="spacious"
          dividers="rows"
          verticalAlign="top"
          hasHover
          emptyState={
            <EmptyState
              headingLevel={2}
              icon={<Icon icon={DocumentTextIcon} size="lg" />}
              title={filter === 'all' ? 'Черновиков пока нет' : 'Черновиков этого вида нет'}
              description={
                filter === 'all'
                  ? 'Попросите в чате подготовить задание или объявление.'
                  : 'Выберите другой вид или попросите в чате подготовить новый черновик.'
              }
              actions={<Button label="Открыть чат" href="/" />}
            />
          }
        />
      </VStack>
    )
  }

  return (
    <ScreenFrame
      title="Черновики"
      description={
        drafts.data
          ? count
            ? `${count} ${plural(count, ['черновик', 'черновика', 'черновиков'])}`
            : 'Черновиков нет'
          : 'Задания, объявления, планы занятий и отзывы, которые подготовил помощник'
      }
      toolbar={
        <TabList role="tablist" value={filter} onChange={value => setFilter(value as KindFilter)} isFullBleed overflow="auto">
          {FILTERS.map(f => (
            <Tab key={f.value} value={f.value} label={f.label} panelId={PANEL_ID} />
          ))}
        </TabList>
      }
      contentPadding={0}>
      <VStack id={PANEL_ID} role="tabpanel" aria-label={`Черновики: ${FILTERS.find(f => f.value === filter)?.label}`}>
        {content}
      </VStack>
    </ScreenFrame>
  )
}

function DraftPage({ id }: { id: string }) {
  return (
    <ScreenFrame
      title="Черновик"
      description="Правка, версии и публикация"
      actions={<Button label="Все черновики" variant="ghost" size="sm" href="/drafts" />}
      contentWidth={1200}>
      <DraftSheet key={id} draftId={id} layout="page" />
    </ScreenFrame>
  )
}

export function DraftsPage() {
  const { id } = useParams()
  return id ? <DraftPage id={id} /> : <DraftList />
}
