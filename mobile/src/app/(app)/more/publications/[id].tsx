// One record of the journal: its facts and the text exactly as published, under the green stamp.
import { router, useLocalSearchParams } from 'expo-router'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useMe, usePublications } from '@/api/queries'
import { courseTitle, PlainText, Stamp } from '@/components'
import { formatDayTime } from '@/lib/format'
import { DRAFT_KIND_LABELS } from '@/lib/labels'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, Facts, LoadingView, PaperSheet } from '@/ui'

export default function PublicationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const publications = usePublications()
  const me = useMe()
  const publication = publications.data?.publications.find(p => p.id === id)

  let content
  if (publications.isPending) content = <LoadingView label="Загружаю запись" />
  else if (publications.error) {
    content = <ErrorView title="Не удалось загрузить журнал публикаций" error={publications.error} onRetry={() => void publications.refetch()} />
  } else if (!publication) {
    content = <EmptyView title="Запись не найдена" description="Возможно, стенд сбросили. Откройте журнал заново." />
  } else {
    content = (
      <View style={{ gap: theme.space.lg }}>
        <Stamp detail={formatDayTime(publication.published_at)} />
        <AppText variant="mono" tone="graphite" selectable>
          {publication.id}
        </AppText>
        <Facts
          items={[
            { label: 'Опубликовано', value: formatDayTime(publication.published_at) },
            { label: 'Курс', value: courseTitle(me.data?.courses ?? [], publication.course_id) },
            { label: 'Группа', value: publication.group_id },
            { label: 'Срок сдачи', value: publication.deadline ? formatDayTime(publication.deadline) : 'Не задан' },
            { label: 'Черновик', value: `${DRAFT_KIND_LABELS[publication.kind]}, версия ${publication.version}` },
          ]}
        />
        <Button
          label="Открыть черновик"
          variant="secondary"
          onPress={() => router.navigate({ pathname: '/drafts/[id]', params: { id: publication.draft_id } })}
        />
        <PaperSheet>
          <View style={{ gap: theme.space.md }}>
            <AppText variant="heading" accessibilityRole="header">
              {publication.title}
            </AppText>
            <PlainText text={publication.body} />
          </View>
        </PaperSheet>
      </View>
    )
  }
  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ padding: theme.space.lg, paddingBottom: insets.bottom + theme.space.xxl, flexGrow: 1 }}>
      {content}
    </ScrollView>
  )
}
