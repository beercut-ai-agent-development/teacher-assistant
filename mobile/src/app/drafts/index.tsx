// «Черновики»: rows (title, kind, course and group, version, deadline) with kind filter chips.
import { router } from 'expo-router'
import { useState } from 'react'
import { FlatList, RefreshControl, ScrollView, View } from 'react-native'

import { useDrafts, useMe } from '@/api/queries'
import type { Draft, DraftKind } from '@/api/types'
import { courseTitle } from '@/components'
import { formatDayTime, plural } from '@/lib/format'
import { DRAFT_KIND_LABELS } from '@/lib/labels'
import { useTheme } from '@/theme'
import { AppText, Chip, EmptyView, ErrorView, LoadingView, Row, SectionItem, usePullRefresh } from '@/ui'

type KindFilter = DraftKind | 'all'

const FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'assignment', label: 'Задания' },
  { value: 'announcement', label: 'Объявления' },
  { value: 'lesson_plan', label: 'Планы занятий' },
  { value: 'feedback', label: 'Отзывы' },
]

export default function DraftsScreen() {
  const theme = useTheme()
  const [filter, setFilter] = useState<KindFilter>('all')
  const drafts = useDrafts(filter === 'all' ? null : filter)
  const pull = usePullRefresh(drafts.refetch)
  const me = useMe()
  const courses = me.data?.courses ?? []
  const rows = drafts.data?.drafts ?? []

  const subtitle = (draft: Draft) =>
    [
      DRAFT_KIND_LABELS[draft.kind],
      `${courseTitle(courses, draft.course_id)}${draft.current.group_id ? `, ${draft.current.group_id}` : ''}`,
      `версия ${draft.current.version}`,
      draft.current.deadline ? `срок ${formatDayTime(draft.current.deadline)}` : null,
    ]
      .filter(Boolean)
      .join(' · ')

  const header = (
    <View style={{ gap: theme.space.xs, paddingTop: theme.space.xs }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel="Вид черновика"
        contentContainerStyle={{ gap: theme.space.sm, paddingHorizontal: theme.space.lg }}>
        {FILTERS.map(item => (
          <Chip key={item.value} label={item.label} isSelected={filter === item.value} onPress={() => setFilter(item.value)} />
        ))}
      </ScrollView>
      {drafts.data ? (
        <AppText variant="caption" tone="graphite" style={{ paddingHorizontal: theme.space.lg, paddingBottom: theme.space.xs }}>
          {rows.length ? `${rows.length} ${plural(rows.length, ['черновик', 'черновика', 'черновиков'])}` : 'Черновиков нет'}
        </AppText>
      ) : null}
    </View>
  )

  let empty
  if (drafts.isPending) empty = <LoadingView label="Загружаю черновики" />
  else if (drafts.error) {
    empty = <ErrorView title="Не удалось загрузить черновики" error={drafts.error} onRetry={() => void drafts.refetch()} isRetrying={drafts.isFetching} />
  } else {
    empty = (
      <EmptyView
        testID="drafts-empty"
        title={filter === 'all' ? 'Черновиков пока нет' : 'Черновиков этого вида нет'}
        description={
          filter === 'all'
            ? 'Попросите в чате подготовить задание или объявление.'
            : 'Выберите другой вид или попросите в чате подготовить новый черновик.'
        }
        action={filter === 'all' ? { label: 'Открыть чат', onPress: () => router.navigate('/') } : { label: 'Показать все', onPress: () => setFilter('all') }}
      />
    )
  }

  return (
    <FlatList
      style={{ backgroundColor: theme.colors.canvas }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: theme.space.lg }}
      data={drafts.error ? [] : rows}
      keyExtractor={draft => draft.id}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      refreshControl={
        <RefreshControl {...pull} tintColor={theme.colors.blue} />
      }
      renderItem={({ item, index }) => (
        <SectionItem isFirst={index === 0} isLast={index === rows.length - 1}>
          <Row
            testID={`draft-${item.id}`}
            title={item.current.title}
            subtitle={subtitle(item)}
            onPress={() => router.push({ pathname: '/drafts/[id]', params: { id: item.id } })}
          />
        </SectionItem>
      )}
    />
  )
}
