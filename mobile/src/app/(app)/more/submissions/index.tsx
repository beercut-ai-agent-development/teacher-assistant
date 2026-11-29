// «Работы»: the works the teacher uploaded. «Выбрать файл» (the document picker) or «Вставить
// текст» uploads one; the server decides what it accepts and its sentence is shown as given.
// «Проверить» opens the chat with the work attached.
import * as DocumentPicker from 'expo-document-picker'
import { router } from 'expo-router'
import { FlatList, RefreshControl, View } from 'react-native'

import { useSubmissions, useUploadSubmission } from '@/api/queries'
import type { SubmissionInfo } from '@/api/types'
import { openChatWithWork } from '@/lib/attachedWork'
import { formatBytes, formatDayTime } from '@/lib/format'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, Notice, Row } from '@/ui'

/** Types the picker offers: plain text and SQL; the server checks the content itself. */
const PICK_TYPES = ['text/plain', 'application/sql', 'text/x-sql', 'public.plain-text', 'public.text']

function UploadBlock() {
  const theme = useTheme()
  const upload = useUploadSubmission()
  const uploaded: SubmissionInfo | undefined = upload.data

  const pick = async () => {
    if (upload.isPending) return
    const result = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, copyToCacheDirectory: true, multiple: false })
    if (result.canceled || !result.assets?.length) return
    const asset = result.assets[0]
    upload.mutate({ file: { uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? null } })
  }

  return (
    <View style={{ padding: theme.space.lg, gap: theme.space.md, borderBottomWidth: 1, borderBottomColor: theme.colors.hairline }}>
      <View style={{ gap: theme.space.xxs }}>
        <AppText variant="heading" accessibilityRole="header">
          Загрузить работу
        </AppText>
        <AppText variant="caption" tone="graphite">
          Файл .sql или .txt до 64 КБ в кодировке UTF-8, или текст работы целиком.
        </AppText>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
        <Button label="Выбрать файл" icon="document-attach-outline" isLoading={upload.isPending} onPress={() => void pick()} />
        <Button label="Вставить текст" variant="secondary" icon="clipboard-outline" disabled={upload.isPending} onPress={() => router.push('/more/submissions/paste')} />
      </View>
      {upload.error ? <Notice tone="error" title="Работа не загружена" description={upload.error.message} testID="upload-error" /> : null}
      {uploaded ? (
        <Notice tone="success" title={`Загружено: ${uploaded.name}`} description={formatBytes(uploaded.size)}>
          <Button label="Проверить в чате" variant="secondary" onPress={() => openChatWithWork(uploaded.id)} />
        </Notice>
      ) : null}
    </View>
  )
}

export default function SubmissionsScreen() {
  const theme = useTheme()
  const submissions = useSubmissions()
  const rows = submissions.data?.submissions ?? []

  let empty
  if (submissions.isPending) empty = <LoadingView label="Загружаю работы" />
  else if (submissions.error) {
    empty = <ErrorView title="Не удалось загрузить работы" error={submissions.error} onRetry={() => void submissions.refetch()} isRetrying={submissions.isFetching} />
  } else {
    empty = (
      <EmptyView
        testID="submissions-empty"
        icon="file-tray-outline"
        title="Работ пока нет"
        description="Загрузите файл студента выше или вставьте текст работы."
      />
    )
  }

  return (
    <FlatList
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ flexGrow: 1 }}
      data={submissions.error ? [] : rows}
      keyExtractor={item => item.id}
      ListHeaderComponent={
        <>
          <UploadBlock />
          {rows.length ? (
            <AppText variant="heading" accessibilityRole="header" style={{ paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, paddingBottom: theme.space.xs }}>
              Загруженные работы
            </AppText>
          ) : null}
        </>
      }
      ListEmptyComponent={empty}
      refreshControl={<RefreshControl refreshing={submissions.isRefetching} onRefresh={() => void submissions.refetch()} tintColor={theme.colors.blue} />}
      renderItem={({ item }) => (
        <Row
          testID={`submission-${item.id}`}
          title={item.name}
          subtitle={`${formatBytes(item.size)}, ${formatDayTime(item.created_at)}`}
          accessibilityHint="Открывает текст работы"
          onPress={() => router.push({ pathname: '/more/submissions/[id]', params: { id: item.id } })}
          trailing={<Button label="Проверить" variant="secondary" accessibilityHint={`Открывает чат с работой ${item.name}`} onPress={() => openChatWithWork(item.id)} />}
        />
      )}
    />
  )
}
