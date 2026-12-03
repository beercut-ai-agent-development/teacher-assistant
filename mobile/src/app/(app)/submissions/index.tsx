// «Работы»: the works the teacher uploaded. «Выбрать файл» (the document picker) or «Вставить
// текст» uploads one; the server decides what it accepts and its sentence is shown as given.
// «Проверить» opens the chat with the work attached.
import { router } from 'expo-router'
import { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'

import { useSubmissions, useUploadSubmission } from '@/api/queries'
import type { SubmissionInfo } from '@/api/types'
import { openChatWithWork } from '@/lib/attachedWork'
import { formatBytes, formatDayTime } from '@/lib/format'
import { PICK_FAILED, PICK_FAILED_DESCRIPTION, pickWorkFile } from '@/lib/pickWork'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, Notice, Row, Section, SectionItem, usePullRefresh } from '@/ui'

function UploadBlock() {
  const theme = useTheme()
  const upload = useUploadSubmission()
  const uploaded: SubmissionInfo | undefined = upload.data
  const [pickFailed, setPickFailed] = useState(false)

  const pick = async () => {
    if (upload.isPending) return
    setPickFailed(false)
    let file
    try {
      file = await pickWorkFile()
    } catch {
      setPickFailed(true)
      return
    }
    if (file) upload.mutate({ file })
  }

  return (
    <Section style={{ margin: theme.space.lg }}>
      <View style={{ padding: theme.space.lg, gap: theme.space.md }}>
        <View style={{ gap: theme.space.xxs }}>
          <AppText variant="heading" accessibilityRole="header">
            Загрузить работу
          </AppText>
          <AppText variant="caption" tone="graphite">
            Выберите файл .sql или .txt до 64 КБ или вставьте текст работы.
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
          <Button label="Выбрать файл" icon="document-attach-outline" isLoading={upload.isPending} onPress={() => void pick()} />
          <Button label="Вставить текст" variant="secondary" icon="clipboard-outline" disabled={upload.isPending} onPress={() => router.push('/submissions/paste')} />
        </View>
        {pickFailed ? <Notice tone="error" title={PICK_FAILED} description={PICK_FAILED_DESCRIPTION} /> : null}
        {upload.error ? <Notice tone="error" title="Работа не загружена" description={upload.error.message} testID="upload-error" /> : null}
        {uploaded ? (
          <Notice tone="success" title={`Загружено: ${uploaded.name}`} description={formatBytes(uploaded.size)}>
            <Button label="Проверить в чате" variant="secondary" onPress={() => openChatWithWork(uploaded.id)} />
          </Notice>
        ) : null}
      </View>
    </Section>
  )
}

export default function SubmissionsScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const submissions = useSubmissions()
  const pull = usePullRefresh(submissions.refetch)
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
      style={{ backgroundColor: theme.colors.canvas }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: theme.space.lg + tabBarInset }}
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
      refreshControl={<RefreshControl {...pull} tintColor={theme.colors.blue} />}
      renderItem={({ item, index }) => (
        <SectionItem isFirst={index === 0} isLast={index === rows.length - 1}>
          <Row
            testID={`submission-${item.id}`}
            title={item.name}
            subtitle={`${formatBytes(item.size)}, ${formatDayTime(item.created_at)}`}
            accessibilityHint="Открывает текст работы"
            onPress={() => router.push({ pathname: '/submissions/[id]', params: { id: item.id } })}
            trailing={<Button label="Проверить" variant="secondary" size="sm" accessibilityHint={`Открывает чат с работой ${item.name}`} onPress={() => openChatWithWork(item.id)} />}
          />
        </SectionItem>
      )}
    />
  )
}
