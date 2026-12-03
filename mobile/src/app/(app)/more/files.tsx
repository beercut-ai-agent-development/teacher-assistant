// «Файлы»: presentations the assistant made. «Скачать» fetches the file with the bearer header and
// opens the share sheet.
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'

import { useFiles, useMe } from '@/api/queries'
import type { StoredFile } from '@/api/types'
import { courseTitle } from '@/components'
import { formatBytes, formatDayTime, plural } from '@/lib/format'
import { saveFailure, saveFile } from '@/lib/saveFile'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, Notice, Row, SectionItem, usePullRefresh } from '@/ui'

const KIND_LABELS: Record<string, string> = { pptx: 'Презентация PowerPoint' }

export default function FilesScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const files = useFiles()
  const pull = usePullRefresh(files.refetch)
  const me = useMe()
  const courses = me.data?.courses ?? []
  const rows = files.data?.files ?? []
  const [downloading, setDownloading] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ title: string; description: string } | null>(null)
  // A ref, not state: two taps in one frame must not start two downloads.
  const busy = useRef(false)

  const download = async (file: StoredFile) => {
    if (busy.current) return
    busy.current = true
    setDownloading(file.id)
    setFailure(null)
    try {
      await saveFile(file)
    } catch (error) {
      setFailure(saveFailure(error, file.name))
    } finally {
      busy.current = false
      setDownloading(null)
    }
  }

  const header = (
    <View style={{ padding: theme.space.lg, gap: theme.space.md }}>
      <AppText tone="graphite">
        {files.data && rows.length
          ? `${rows.length} ${plural(rows.length, ['файл', 'файла', 'файлов'])}: презентации, которые сделал помощник`
          : 'Презентации, которые сделал помощник'}
      </AppText>
      {failure ? (
        <Notice tone="error" title={failure.title} description={failure.description}>
          <Button label="Скрыть" variant="ghost" onPress={() => setFailure(null)} />
        </Notice>
      ) : null}
    </View>
  )

  let empty
  if (files.isPending) empty = <LoadingView label="Загружаю файлы" />
  else if (files.error) {
    empty = <ErrorView title="Не удалось загрузить файлы" error={files.error} onRetry={() => void files.refetch()} isRetrying={files.isFetching} />
  } else {
    empty = (
      <EmptyView
        testID="files-empty"
        icon="easel-outline"
        title="Файлов пока нет"
        description="Попросите в чате сделать слайды, например «Сделай слайды по JOIN для ИС-21»."
        action={{ label: 'Открыть чат', onPress: () => router.navigate('/') }}
      />
    )
  }

  return (
    <FlatList
      style={{ backgroundColor: theme.colors.canvas }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: theme.space.lg + tabBarInset }}
      data={files.error ? [] : rows}
      keyExtractor={item => item.id}
      ListHeaderComponent={files.error ? undefined : header}
      ListEmptyComponent={empty}
      refreshControl={<RefreshControl {...pull} tintColor={theme.colors.blue} />}
      renderItem={({ item, index }) => (
        <SectionItem isFirst={index === 0} isLast={index === rows.length - 1}>
          <Row
            testID={`file-${item.id}`}
            title={item.name}
            subtitle={`${KIND_LABELS[item.kind] ?? item.kind} · ${courseTitle(courses, item.course_id)} · ${formatBytes(item.size)} · ${formatDayTime(item.created_at)}`}
            trailing={
              <Button
                label="Скачать"
                variant="secondary"
                icon="share-outline"
                accessibilityHint={`Скачивает ${item.name} и открывает меню «Поделиться»`}
                isLoading={downloading === item.id}
                disabled={downloading !== null && downloading !== item.id}
                onPress={() => void download(item)}
              />
            }
          />
        </SectionItem>
      )}
    />
  )
}
