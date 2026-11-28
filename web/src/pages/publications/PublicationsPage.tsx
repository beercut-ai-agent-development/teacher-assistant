// «Публикации»: the stand's journal of publications with the counter of records (Astryx `table`
// template). A record opens in a drawer with its text as a sheet, exactly as published.
import { useMemo, useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { Link } from '@astryxdesign/core/Link'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { VStack } from '@astryxdesign/core/Stack'
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { BookOpenIcon } from '@heroicons/react/24/outline'
import { useMe, usePublications } from '../../api/queries'
import type { CourseInfo, Publication } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatDayTime } from '../../app/format'
import { DRAFT_KIND_LABELS } from '../../app/labels'
import { AnimatedNumber } from '../../components/AnimatedNumber'
import { PlainText } from '../../components/PlainText'
import { Sheet } from '../../components/Sheet'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'

type PublicationRow = Publication & Record<string, unknown>

function courseTitle(courses: CourseInfo[], id: string) {
  return courses.find(course => course.id === id)?.title ?? id
}

function PublicationDrawer({
  publication,
  courses,
  onClose,
}: {
  publication: Publication | null
  courses: CourseInfo[]
  onClose: () => void
}) {
  return (
    <Drawer
      isOpen={publication !== null}
      onOpenChange={isOpen => !isOpen && onClose()}
      label="Публикация"
      width={600}
      experimental={{ isFullWidthOnMobile: true }}>
      {publication && (
        <Layout
          header={<DrawerHeader title="Публикация" subtitle={publication.id} onOpenChange={isOpen => !isOpen && onClose()} />}
          content={
            <LayoutContent>
              <VStack gap={4}>
                <MetadataList columns="multi">
                  <MetadataListItem label="Опубликовано">{formatDayTime(publication.published_at)}</MetadataListItem>
                  <MetadataListItem label="Курс">{courseTitle(courses, publication.course_id)}</MetadataListItem>
                  <MetadataListItem label="Группа">{publication.group_id}</MetadataListItem>
                  <MetadataListItem label="Срок сдачи">
                    {publication.deadline ? formatDayTime(publication.deadline) : 'Не задан'}
                  </MetadataListItem>
                  <MetadataListItem label="Черновик">
                    <Link href={`/drafts/${encodeURIComponent(publication.draft_id)}`}>
                      {`${DRAFT_KIND_LABELS[publication.kind]}, версия ${publication.version}`}
                    </Link>
                  </MetadataListItem>
                </MetadataList>
                <Sheet padding={4}>
                  <VStack gap={3}>
                    <Heading level={3}>{publication.title}</Heading>
                    <PlainText text={publication.body} />
                  </VStack>
                </Sheet>
              </VStack>
            </LayoutContent>
          }
        />
      )}
    </Drawer>
  )
}

export function PublicationsPage() {
  const publications = usePublications()
  const me = useMe()
  const courses = me.data?.courses ?? []
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const [open, setOpen] = useState<Publication | null>(null)
  const rows = useMemo(() => (publications.data?.publications ?? []) as PublicationRow[], [publications.data])

  const titleCell = (publication: Publication) => (
    <VStack gap={0.5} hAlign="start">
      <Link onClick={() => setOpen(publication)} weight="medium">
        {publication.title}
      </Link>
      <Text type="supporting" color="secondary">
        {DRAFT_KIND_LABELS[publication.kind]}, версия {publication.version}
      </Text>
    </VStack>
  )

  const wide: TableColumn<PublicationRow>[] = [
    {
      key: 'published_at',
      header: 'Опубликовано',
      width: pixel(170),
      renderCell: p => <Text hasTabularNumbers>{formatDayTime(p.published_at)}</Text>,
    },
    { key: 'title', header: 'Публикация', width: proportional(3), renderCell: titleCell },
    {
      key: 'course_id',
      header: 'Курс и группа',
      width: proportional(2),
      renderCell: p => <Text>{`${courseTitle(courses, p.course_id)}, ${p.group_id}`}</Text>,
    },
    {
      key: 'deadline',
      header: 'Срок сдачи',
      width: pixel(170),
      renderCell: p => (
        <Text color={p.deadline ? 'primary' : 'secondary'} hasTabularNumbers>
          {p.deadline ? formatDayTime(p.deadline) : 'не задан'}
        </Text>
      ),
    },
    {
      key: 'id',
      header: 'Запись',
      width: pixel(180),
      renderCell: p => (
        <Text type="code" color="secondary">
          {p.id}
        </Text>
      ),
    },
  ]
  const narrow: TableColumn<PublicationRow>[] = [
    {
      key: 'title',
      header: 'Публикация',
      width: proportional(1),
      renderCell: p => (
        <VStack gap={0.5}>
          {titleCell(p)}
          <Text type="supporting" color="secondary">
            {`${courseTitle(courses, p.course_id)}, ${p.group_id}, ${formatDayTime(p.published_at)}`}
          </Text>
          <Text type="code" color="secondary">
            {p.id}
          </Text>
        </VStack>
      ),
    },
  ]

  let content
  if (publications.isPending) {
    content = (
      <VStack gap={3} padding={6} role="status" aria-busy="true" aria-label="Загружаю журнал">
        <Skeleton height={48} />
        <Skeleton height={48} />
      </VStack>
    )
  } else if (publications.error) {
    content = (
      <VStack padding={6}>
        <Banner
          status="error"
          title="Не удалось загрузить журнал публикаций"
          description={publications.error.message}
          endContent={<Button label="Повторить" size="sm" onClick={() => void publications.refetch()} />}
        />
      </VStack>
    )
  } else {
    content = (
      <VStack paddingInline={4}>
        <Table<PublicationRow>
          data={rows}
          columns={isNarrow ? narrow : wide}
          idKey="id"
          density="spacious"
          dividers="rows"
          verticalAlign="top"
          hasHover
          emptyState={
            <EmptyState
              headingLevel={2}
              icon={<Icon icon={BookOpenIcon} size="lg" />}
              title="Публикаций пока нет"
              description="Запись появляется здесь, когда вы подтверждаете предпросмотр задания или объявления."
            />
          }
        />
      </VStack>
    )
  }

  return (
    <ScreenFrame
      title="Публикации"
      description="Журнал стенда: что опубликовано, для какой группы и когда"
      actions={
        publications.data ? (
          <VStack gap={0} hAlign="end">
            <Text type="supporting" color="secondary">
              Записей в журнале
            </Text>
            <AnimatedNumber value={publications.data.total} label="Записей в журнале" />
          </VStack>
        ) : null
      }
      contentPadding={0}>
      {content}
      <PublicationDrawer publication={open} courses={courses} onClose={() => setOpen(null)} />
    </ScreenFrame>
  )
}
