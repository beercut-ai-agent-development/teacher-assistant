// «Расписание»: the teacher's lessons for a period, filtered by course and group. Built from the
// Astryx `table` page template (a header with the title and controls over an edge-to-edge Table).
import { useMemo, useState } from 'react'
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table'
import { TabList, Tab } from '@astryxdesign/core/TabList'
import { Selector } from '@astryxdesign/core/Selector'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Icon } from '@astryxdesign/core/Icon'
import { CalendarIcon, CloudIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../../api/client'
import { useMe, useSchedule } from '../../api/queries'
import type { CourseInfo, Lesson, SchedulePeriod } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatDayShort, formatTime, plural } from '../../app/format'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'

const PERIODS: { value: SchedulePeriod; label: string }[] = [
  { value: 'today', label: 'Сегодня' },
  { value: 'tomorrow', label: 'Завтра' },
  { value: 'week', label: 'Неделя' },
  { value: 'next', label: 'Ближайшее' },
]

const ALL = 'all'
const PANEL_ID = 'schedule-period-panel'

type LessonRow = Lesson & Record<string, unknown>

function groupOptions(courses: CourseInfo[], courseId: string | null) {
  const groups = courses.filter(course => !courseId || course.id === courseId).flatMap(course => course.groups)
  return [...new Set(groups)].sort((a, b) => a.localeCompare(b, 'ru'))
}

function lessonCountLabel(count: number, period: SchedulePeriod) {
  if (period === 'next') return count ? 'Ближайшее занятие' : 'Ближайших занятий нет'
  if (count === 0) return 'Занятий нет'
  return `${count} ${plural(count, ['занятие', 'занятия', 'занятий'])}`
}

const wideColumns: TableColumn<LessonRow>[] = [
  {
    key: 'starts_at',
    header: 'Когда',
    width: pixel(200),
    renderCell: lesson => (
      <VStack gap={0.5}>
        <Text weight="medium" hasTabularNumbers>
          {formatTime(lesson.starts_at)}–{formatTime(lesson.ends_at)}
        </Text>
        <Text type="supporting" color="secondary">
          {formatDayShort(lesson.starts_at)}
        </Text>
      </VStack>
    ),
  },
  {
    key: 'topic',
    header: 'Занятие',
    width: proportional(2),
    renderCell: lesson => (
      <VStack gap={0.5}>
        <Text weight="medium">{lesson.topic}</Text>
        <Text type="supporting" color="secondary">
          {lesson.kind}
        </Text>
      </VStack>
    ),
  },
  {
    key: 'course_title',
    header: 'Курс',
    width: proportional(1),
    renderCell: lesson => <Text>{lesson.course_title}</Text>,
  },
  {
    key: 'group_id',
    header: 'Группа',
    width: pixel(112),
    renderCell: lesson => <Text>{lesson.group_id}</Text>,
  },
  {
    key: 'room',
    header: 'Аудитория',
    width: pixel(120),
    renderCell: lesson => <Text hasTabularNumbers>{lesson.room}</Text>,
  },
]

// In a narrow column one row carries everything, so the table never scrolls sideways.
const narrowColumns: TableColumn<LessonRow>[] = [
  {
    key: 'starts_at',
    header: 'Когда',
    width: pixel(120),
    renderCell: lesson => (
      <VStack gap={0.5}>
        <Text weight="medium" hasTabularNumbers>
          {formatTime(lesson.starts_at)}–{formatTime(lesson.ends_at)}
        </Text>
        <Text type="supporting" color="secondary">
          {formatDayShort(lesson.starts_at)}
        </Text>
      </VStack>
    ),
  },
  {
    key: 'topic',
    header: 'Занятие',
    width: proportional(1),
    renderCell: lesson => (
      <VStack gap={0.5}>
        <Text weight="medium">{lesson.topic}</Text>
        <Text type="supporting" color="secondary">
          {lesson.kind}, {lesson.course_title}, {lesson.group_id}, ауд. {lesson.room}
        </Text>
      </VStack>
    ),
  },
]

export function SchedulePage() {
  const [period, setPeriod] = useState<SchedulePeriod>('today')
  const [courseId, setCourseId] = useState<string | null>(null)
  const [groupId, setGroupId] = useState<string | null>(null)
  // Below `lg` the content column beside the navigation is too narrow for five columns.
  const isNarrow = useMediaPreference(NARROW_QUERY)

  const me = useMe()
  const courses = me.data?.courses ?? []
  const groups = groupOptions(courses, courseId)
  const schedule = useSchedule({ period, courseId, groupId })
  const rows = useMemo(() => (schedule.data?.lessons ?? []) as LessonRow[], [schedule.data])

  const courseOptions = [{ value: ALL, label: 'Все курсы' }, ...courses.map(c => ({ value: c.id, label: c.title }))]
  const groupSelectOptions = [{ value: ALL, label: 'Все группы' }, ...groups.map(g => ({ value: g, label: g }))]

  const error = schedule.error
  const isUnavailable = error instanceof ApiError && error.code === 'source_unavailable'

  const toolbar = (
    <VStack gap={3}>
      <HStack wrap="wrap" gap={3} vAlign="end">
        <Selector
          indicatorPosition="start"
          label="Курс"
          size="sm"
          width={240}
          options={courseOptions}
          value={courseId ?? ALL}
          isLoading={me.isPending}
          onChange={value => {
            const next = value && value !== ALL ? value : null
            setCourseId(next)
            if (next && groupId && !groupOptions(courses, next).includes(groupId)) setGroupId(null)
          }}
        />
        <Selector
          indicatorPosition="start"
          label="Группа"
          size="sm"
          width={180}
          options={groupSelectOptions}
          value={groupId ?? ALL}
          isLoading={me.isPending}
          onChange={value => setGroupId(value && value !== ALL ? value : null)}
        />
      </HStack>
      <TabList
        role="tablist"
        value={period}
        onChange={value => setPeriod(value as SchedulePeriod)}
        isFullBleed
        overflow="auto">
        {PERIODS.map(p => (
          <Tab key={p.value} value={p.value} label={p.label} panelId={PANEL_ID} />
        ))}
      </TabList>
    </VStack>
  )

  let content
  if (schedule.isPending) {
    content = (
      <VStack gap={3} padding={6} role="status" aria-busy="true" aria-label="Загружаю расписание">
        <Skeleton height={48} />
        <Skeleton height={48} />
        <Skeleton height={48} />
      </VStack>
    )
  } else if (isUnavailable) {
    content = (
      <EmptyState
        headingLevel={2}
        icon={<Icon icon={CloudIcon} size="lg" />}
        title="Расписание сейчас недоступно"
        description="Сервис расписания не ответил. Повторите запрос чуть позже."
        actions={<Button label="Повторить" variant="secondary" isLoading={schedule.isFetching} onClick={() => void schedule.refetch()} />}
      />
    )
  } else if (error) {
    content = (
      <VStack padding={6}>
        <Banner
          status="error"
          title="Не удалось загрузить расписание"
          description={error.message}
          endContent={<Button label="Повторить" variant="secondary" size="sm" onClick={() => void schedule.refetch()} />}
        />
      </VStack>
    )
  } else {
    content = (
      // The inline padding plus the cells' own padding put the first column on the header's text line.
      <VStack paddingInline={4}>
        <Table<LessonRow>
          data={rows}
          columns={isNarrow ? narrowColumns : wideColumns}
          idKey="id"
          density="spacious"
          dividers="rows"
          verticalAlign="top"
          hasHover
          emptyState={
            <EmptyState
              headingLevel={2}
              icon={<Icon icon={CalendarIcon} size="lg" />}
              title="На этот период занятий нет"
              description={courseId || groupId ? 'Попробуйте другой период или снимите фильтры.' : 'Попробуйте другой период.'}
            />
          }
        />
      </VStack>
    )
  }

  const periodLabel = PERIODS.find(p => p.value === period)?.label ?? ''

  return (
    <ScreenFrame
      title="Расписание"
      description={
        schedule.data ? lessonCountLabel(rows.length, period) : 'Ваши занятия по курсам и группам'
      }
      toolbar={toolbar}
      contentPadding={0}>
      <VStack id={PANEL_ID} role="tabpanel" aria-label={`Расписание: ${periodLabel}`}>
        {content}
      </VStack>
    </ScreenFrame>
  )
}
