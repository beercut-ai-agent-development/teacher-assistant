// «Публикации»: the stand's journal with the counter of records; a record opens on its own screen.
import { router } from 'expo-router'
import { useMemo } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'

import { useMe, usePublications } from '@/api/queries'
import { CountingNumber, courseTitle } from '@/components'
import { formatDayTime } from '@/lib/format'
import { DRAFT_KIND_LABELS } from '@/lib/labels'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, EmptyView, ErrorView, LoadingView, Row, SectionItem, usePullRefresh } from '@/ui'

export default function PublicationsScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const publications = usePublications()
  const pull = usePullRefresh(publications.refetch)
  const me = useMe()
  const courses = me.data?.courses ?? []
  // Newest first. The server lists the oldest first; equal times (the stand's clock stands still)
  // keep the reverse of its order.
  const rows = useMemo(
    () => [...(publications.data?.publications ?? [])].reverse().sort((a, b) => b.published_at.localeCompare(a.published_at)),
    [publications.data],
  )

  const header = (
    <View style={{ padding: theme.space.lg, gap: theme.space.xs, borderBottomWidth: 1, borderBottomColor: theme.colors.hairline }}>
      <AppText tone="graphite">Журнал стенда: что опубликовано, для какой группы и когда</AppText>
      {publications.data ? (
        <View style={{ marginTop: theme.space.sm }}>
          <AppText variant="caption" tone="graphite">
            Записей в журнале
          </AppText>
          <CountingNumber value={publications.data.total} label="Записей в журнале" testID="publications-total" />
        </View>
      ) : null}
    </View>
  )

  let empty
  if (publications.isPending) empty = <LoadingView label="Загружаю журнал" />
  else if (publications.error) {
    empty = (
      <ErrorView
        title="Не удалось загрузить журнал публикаций"
        error={publications.error}
        onRetry={() => void publications.refetch()}
        isRetrying={publications.isFetching}
      />
    )
  } else {
    empty = (
      <EmptyView
        testID="publications-empty"
        icon="book-outline"
        title="Публикаций пока нет"
        description="Запись появляется здесь, когда вы подтверждаете предпросмотр задания или объявления."
        action={{ label: 'Открыть черновики', onPress: () => router.navigate('/drafts') }}
      />
    )
  }

  return (
    <FlatList
      testID="publications-list"
      style={{ backgroundColor: theme.colors.canvas }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: theme.space.lg + tabBarInset }}
      data={publications.error ? [] : rows}
      keyExtractor={item => item.id}
      ListHeaderComponent={publications.error ? undefined : header}
      ListEmptyComponent={empty}
      refreshControl={<RefreshControl {...pull} tintColor={theme.colors.blue} />}
      renderItem={({ item, index }) => (
        <SectionItem isFirst={index === 0} isLast={index === rows.length - 1}>
          <Row
            testID={`publication-${item.id}`}
            title={item.title}
            subtitle={`${DRAFT_KIND_LABELS[item.kind]}, версия ${item.version} · ${courseTitle(courses, item.course_id)}, ${item.group_id} · ${formatDayTime(item.published_at)}`}
            onPress={() => router.push({ pathname: '/more/publications/[id]', params: { id: item.id } })}
          />
        </SectionItem>
      )}
    />
  )
}
