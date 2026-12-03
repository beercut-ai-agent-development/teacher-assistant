// «Расписание»: the teacher's lessons for a period, filtered by course and group, with
// pull-to-refresh and the loading, empty and error states. Texts are the web client's. The list
// scrolls under the tab bar and its end stops above it (the bottom inset of the tab's safe area).
import { useMemo, useState } from 'react'
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { isSourceUnavailable } from '@/api/errors'
import { useMe, useSchedule } from '@/api/queries'
import type { CourseInfo, Lesson, SchedulePeriod } from '@/api/types'
import { formatDayShort, formatTime, plural } from '@/lib/format'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, Chip, EmptyView, ErrorView, LoadingView, ScreenHeader, SegmentedControl, usePullRefresh, type SegmentOption } from '@/ui'

const PERIODS: readonly SegmentOption<SchedulePeriod>[] = [
  { value: 'today', label: 'Сегодня' },
  { value: 'tomorrow', label: 'Завтра' },
  { value: 'week', label: 'Неделя' },
  { value: 'next', label: 'Ближайшее' },
]

function groupOptions(courses: CourseInfo[], courseId: string | null) {
  const groups = courses.filter(course => !courseId || course.id === courseId).flatMap(course => course.groups)
  return [...new Set(groups)].sort((a, b) => a.localeCompare(b, 'ru'))
}

function lessonCountLabel(count: number, period: SchedulePeriod) {
  if (period === 'next') return count ? 'Ближайшее занятие' : 'Ближайших занятий нет'
  if (count === 0) return 'Занятий нет'
  return `${count} ${plural(count, ['занятие', 'занятия', 'занятий'])}`
}

function LessonRow({ lesson }: { lesson: Lesson }) {
  const theme = useTheme()
  const time = `${formatTime(lesson.starts_at)}–${formatTime(lesson.ends_at)}`
  const day = formatDayShort(lesson.starts_at)
  const meta = `${lesson.kind} · ${lesson.course_title} · ${lesson.group_id} · ауд. ${lesson.room}`
  return (
    <View
      testID={`lesson-${lesson.id}`}
      accessible
      accessibilityLabel={`${day}, ${time}. ${lesson.topic}. ${lesson.kind}, ${lesson.course_title}, группа ${lesson.group_id}, аудитория ${lesson.room}`}
      style={[
        styles.lesson,
        {
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.md,
          gap: theme.space.md,
          backgroundColor: theme.colors.paper,
          borderWidth: 1,
          borderColor: theme.colors.hairline,
          borderRadius: theme.radius.card,
          boxShadow: theme.shadow.card,
          marginBottom: theme.space.sm,
        },
      ]}>
      <View style={[styles.when, { backgroundColor: theme.colors.marker, padding: theme.space.sm, borderRadius: theme.radius.tile }]}>
        <AppText variant="bodyStrong" tabular style={{ color: theme.colors.onMarker }}>
          {formatTime(lesson.starts_at)}
        </AppText>
        <AppText variant="caption" tabular style={{ color: theme.colors.onMarker }}>
          {formatTime(lesson.ends_at)}
        </AppText>
      </View>
      <View style={[styles.flex, { gap: theme.space.xxs }]}>
        <AppText variant="caption" tone="graphite">
          {day}
        </AppText>
        <AppText variant="bodyStrong" style={{ fontFamily: theme.fonts.uiSemiBold }}>
          {lesson.topic}
        </AppText>
        <AppText variant="caption" tone="graphite">
          {meta}
        </AppText>
      </View>
    </View>
  )
}

export default function ScheduleScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const [period, setPeriod] = useState<SchedulePeriod>('today')
  const [courseId, setCourseId] = useState<string | null>(null)
  const [groupId, setGroupId] = useState<string | null>(null)

  const me = useMe()
  const courses = me.data?.courses ?? []
  const groups = groupOptions(courses, courseId)
  const schedule = useSchedule({ period, courseId, groupId })
  const pull = usePullRefresh(schedule.refetch)
  const lessons = useMemo(() => schedule.data?.lessons ?? [], [schedule.data])
  const hasFilters = Boolean(courseId || groupId)

  const chooseCourse = (next: string | null) => {
    setCourseId(next)
    if (next && groupId && !groupOptions(courses, next).includes(groupId)) setGroupId(null)
  }

  const header = (
    <View
      style={{
        padding: theme.space.md,
        marginBottom: theme.space.md,
        borderRadius: theme.radius.screen,
        borderWidth: 1,
        borderColor: theme.colors.hairline,
        backgroundColor: theme.colors.paper,
        boxShadow: theme.shadow.card,
        gap: theme.space.md,
      }}>
      <SegmentedControl options={PERIODS} value={period} onChange={setPeriod} accessibilityLabel="Период" />
      {courses.length > 0 ? (
        <View style={{ gap: theme.space.sm }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -theme.space.md }}
              contentContainerStyle={{ gap: theme.space.sm, paddingVertical: theme.space.xxs, paddingHorizontal: theme.space.md }} accessibilityLabel="Курс">
            <Chip label="Все курсы" isSelected={!courseId} onPress={() => chooseCourse(null)} />
            {courses.map(course => (
              <Chip key={course.id} label={course.title} isSelected={courseId === course.id} onPress={() => chooseCourse(course.id)} />
            ))}
          </ScrollView>
          {groups.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -theme.space.md }}
              contentContainerStyle={{ gap: theme.space.sm, paddingVertical: theme.space.xxs, paddingHorizontal: theme.space.md }} accessibilityLabel="Группа">
              <Chip label="Все группы" isSelected={!groupId} onPress={() => setGroupId(null)} />
              {groups.map(group => (
                <Chip key={group} label={group} isSelected={groupId === group} onPress={() => setGroupId(group)} />
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}
      {schedule.data ? (
        <AppText variant="caption" tone="graphite" accessibilityLiveRegion="polite">
          {lessonCountLabel(lessons.length, period)}
        </AppText>
      ) : null}
    </View>
  )

  let empty
  if (schedule.isPending) {
    empty = <LoadingView label="Загружаю расписание" />
  } else if (isSourceUnavailable(schedule.error)) {
    empty = (
      <EmptyView
        testID="schedule-unavailable"
        icon="cloud-offline-outline"
        title="Расписание сейчас недоступно"
        description="Сервис расписания не ответил. Повторите запрос чуть позже."
        action={{ label: 'Повторить', onPress: () => void schedule.refetch(), isLoading: schedule.isFetching }}
      />
    )
  } else if (schedule.error) {
    empty = (
      <ErrorView
        testID="schedule-error"
        title="Не удалось загрузить расписание"
        error={schedule.error}
        onRetry={() => void schedule.refetch()}
        isRetrying={schedule.isFetching}
      />
    )
  } else {
    empty = (
      <EmptyView
        testID="schedule-empty"
        icon="calendar-clear-outline"
        title="На этот период занятий нет"
        description={hasFilters ? 'Попробуйте другой период или снимите фильтры.' : 'Попробуйте другой период.'}
        action={
          hasFilters
            ? {
                label: 'Снять фильтры',
                onPress: () => {
                  setCourseId(null)
                  setGroupId(null)
                },
              }
            : undefined
        }
      />
    )
  }

  return (
    <View style={styles.flex}>
      <ScreenHeader title="Расписание" />
      <FlatList
        data={schedule.error ? [] : lessons}
        keyExtractor={lesson => lesson.id}
        renderItem={({ item }) => <LessonRow lesson={item} />}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={[styles.grow, { padding: theme.space.lg, paddingBottom: theme.space.lg + tabBarInset }]}
        style={{ backgroundColor: theme.colors.canvas }}
        refreshControl={
          <RefreshControl {...pull} tintColor={theme.colors.graphite} />
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  grow: { flexGrow: 1 },
  flex: { flex: 1 },
  lesson: { flexDirection: 'row', alignItems: 'flex-start' },
  when: { minWidth: 68, alignItems: 'center', gap: 2 },
})
