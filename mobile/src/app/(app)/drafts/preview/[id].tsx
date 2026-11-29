// A prepared publication on its own screen: the steps, what the students will see, and
// «Подтвердить публикацию» / «Отменить». The draft's current version (from the server) marks an
// older preview as outdated before any tap.
import { router, useLocalSearchParams } from 'expo-router'
import { RefreshControl, ScrollView } from 'react-native'

import { ApiError, errorMessage } from '@/api/errors'
import { useDraft, usePreview } from '@/api/queries'
import { PreviewCard } from '@/components'
import { useTheme } from '@/theme'
import { EmptyView, ErrorView, LoadingView } from '@/ui'

export default function PreviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const theme = useTheme()
  const preview = usePreview(id)
  const draft = useDraft(preview.data?.draft_id ?? '', { enabled: Boolean(preview.data) })

  let content
  if (preview.isPending) content = <LoadingView label="Загружаю предпросмотр" />
  else if (preview.error) {
    content =
      preview.error instanceof ApiError && preview.error.code === 'preview_not_found' ? (
        <EmptyView
          icon="document-outline"
          title="Предпросмотр не найден"
          description="Возможно, стенд сбросили. Подготовьте публикацию заново из черновика."
          action={{ label: 'Все черновики', onPress: () => router.navigate('/drafts') }}
        />
      ) : (
        <ErrorView title="Не удалось загрузить предпросмотр" error={preview.error} onRetry={() => void preview.refetch()} isRetrying={preview.isFetching} />
      )
  } else {
    content = (
      <PreviewCard
        key={preview.data.id}
        preview={preview.data}
        currentVersion={draft.data?.current.version ?? null}
        versionCheck={
          draft.data
            ? { status: 'known' }
            : draft.error
              ? { status: 'failed', message: errorMessage(draft.error), onRetry: () => void draft.refetch(), isRetrying: draft.isFetching }
              : { status: 'checking' }
        }
        onPrepared={next => router.replace({ pathname: '/drafts/preview/[id]', params: { id: next.id } })}
        onShowCurrentVersion={draftId => {
          if (router.canGoBack()) router.back()
          else router.replace({ pathname: '/drafts/[id]', params: { id: draftId } })
        }}
        testID="preview-card"
      />
    )
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ padding: theme.space.lg, paddingBottom: theme.space.xxl, flexGrow: 1 }}
      refreshControl={
        <RefreshControl
          refreshing={preview.isRefetching}
          onRefresh={() => {
            void preview.refetch()
            void draft.refetch()
          }}
          tintColor={theme.colors.blue}
        />
      }>
      {content}
    </ScrollView>
  )
}
