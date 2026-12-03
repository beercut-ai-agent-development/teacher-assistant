// «Материалы»: the documents of the teacher's courses, grouped by course.
import { router } from 'expo-router'
import { useMemo } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'

import { isSourceUnavailable } from '@/api/errors'
import { useMaterials, useMe } from '@/api/queries'
import { courseTitle } from '@/components'
import { formatDayTime } from '@/lib/format'
import { documentKindLabel } from '@/lib/labels'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, EmptyView, ErrorView, LoadingView, Row, usePullRefresh } from '@/ui'

export default function MaterialsScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const materials = useMaterials()
  const pull = usePullRefresh(materials.refetch)
  const me = useMe()
  const courses = useMemo(() => me.data?.courses ?? [], [me.data])
  const documents = useMemo(() => materials.data?.documents ?? [], [materials.data])
  const byCourse = useMemo(() => {
    const ids = [...new Set([...courses.map(c => c.id), ...documents.map(d => d.course_id)])]
    return ids
      .map(id => ({ id, title: courseTitle(courses, id), documents: documents.filter(d => d.course_id === id) }))
      .filter(group => group.documents.length)
  }, [courses, documents])

  let content
  if (materials.isPending) content = <LoadingView label="Загружаю материалы" />
  else if (isSourceUnavailable(materials.error)) {
    content = (
      <EmptyView
        testID="materials-unavailable"
        icon="cloud-offline-outline"
        title="Материалы сейчас недоступны"
        description={`${materials.error?.message ?? ''} Сбой стенда выключается на экране «Стенд».`.trim()}
        action={{ label: 'Повторить', onPress: () => void materials.refetch(), isLoading: materials.isFetching }}
      />
    )
  } else if (materials.error) {
    content = <ErrorView title="Не удалось загрузить материалы" error={materials.error} onRetry={() => void materials.refetch()} isRetrying={materials.isFetching} />
  } else if (!byCourse.length) {
    content = <EmptyView testID="materials-empty" icon="folder-open-outline" title="Документов пока нет" description="Документы курсов появятся здесь, когда их добавят на стенд." />
  } else {
    content = (
      <View style={{ gap: theme.space.xl, paddingTop: theme.space.lg }}>
        {byCourse.map(group => (
          <View key={group.id} style={{ gap: theme.space.xs }}>
            <AppText variant="heading" accessibilityRole="header" style={{ paddingHorizontal: theme.space.lg }}>
              {group.title}
            </AppText>
            <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.hairline }}>
              {group.documents.map(doc => (
                <Row
                  key={doc.slug}
                  testID={`document-${doc.course_id}-${doc.slug}`}
                  title={doc.title}
                  subtitle={`${documentKindLabel(doc.kind)}, изменён ${formatDayTime(doc.updated_at)}`}
                  onPress={() => router.push({ pathname: '/more/materials/[courseId]/[slug]', params: { courseId: doc.course_id, slug: doc.slug } })}
                />
              ))}
            </View>
          </View>
        ))}
      </View>
    )
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: theme.space.xxl + tabBarInset }}
      refreshControl={<RefreshControl {...pull} tintColor={theme.colors.blue} />}>
      <AppText tone="graphite" style={{ paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg }}>
        Лекции, практики и методические указания, на которые помощник ссылается в ответах
      </AppText>
      {content}
    </ScrollView>
  )
}
