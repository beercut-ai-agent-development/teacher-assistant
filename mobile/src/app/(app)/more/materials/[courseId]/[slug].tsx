// One course document: the reading view (Markdown on a paper sheet) and «Изменить», which edits
// the whole Markdown text (`PUT`). A link with `?section=` marks that section with the highlighter
// and scrolls to it.
import { Stack, useLocalSearchParams } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { ScrollView, View } from 'react-native'

import { ApiError, isSourceUnavailable } from '@/api/errors'
import { useMaterial, useMe } from '@/api/queries'
import { courseTitle, DocumentEditor, MarkdownText } from '@/components'
import { documentKindLabel } from '@/lib/labels'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { announce, AppText, Button, EmptyView, ErrorView, LoadingView, PaperSheet } from '@/ui'

export default function DocumentScreen() {
  const { courseId, slug, section } = useLocalSearchParams<{ courseId: string; slug: string; section?: string }>()
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const doc = useMaterial(courseId, slug)
  const me = useMe()
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [isSaved, setIsSaved] = useState(false)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const sheetTop = useRef(0)

  // While editing, the editor puts «Сохранить» into the header itself.
  const header = mode === 'edit' ? null : (
    <Stack.Screen
      // The header keeps the short name; the document's own title heads the sheet.
      options={{
        headerRight:
          doc.data && mode === 'read'
            ? () => <Button label="Изменить" variant="ghost" onPress={() => setMode('edit')} />
            : undefined,
      }}
    />
  )

  if (doc.isPending) {
    return (
      <>
        {header}
        <LoadingView label="Загружаю документ" />
      </>
    )
  }
  if (doc.error) {
    const notFound = doc.error instanceof ApiError && doc.error.code === 'document_not_found'
    return (
      <>
        {header}
        {notFound ? (
          <EmptyView title="Документ не найден" description="Возможно, его адрес изменился или стенд сбросили. Откройте список материалов." />
        ) : isSourceUnavailable(doc.error) ? (
          <EmptyView
            icon="cloud-offline-outline"
            title="Материалы сейчас недоступны"
            description={doc.error.message}
            action={{ label: 'Повторить', onPress: () => void doc.refetch(), isLoading: doc.isFetching }}
          />
        ) : (
          <ErrorView title="Не удалось загрузить документ" error={doc.error} onRetry={() => void doc.refetch()} isRetrying={doc.isFetching} />
        )}
      </>
    )
  }

  const document = doc.data
  if (mode === 'edit') {
    return (
      <>
        {header}
        <DocumentEditor
          document={document}
          onClose={() => setMode('read')}
          onSaved={() => {
            setIsSaved(true)
            setMode('read')
            announce('Сохранено')
          }}
        />
      </>
    )
  }

  return (
    <>
      {header}
      <ScrollView
        ref={scroll}
        style={{ backgroundColor: theme.colors.paper }}
        contentContainerStyle={{ padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl + tabBarInset }}>
        <AppText variant="caption" tone="graphite">
          {`${courseTitle(me.data?.courses ?? [], document.course_id)}, ${documentKindLabel(document.kind).toLowerCase()}`}
        </AppText>
        {isSaved ? (
          <AppText tone="stamp" accessibilityLiveRegion="polite">
            Сохранено
          </AppText>
        ) : null}
        <View onLayout={event => (sheetTop.current = event.nativeEvent.layout.y)}>
          <PaperSheet testID="document-sheet">
            <MarkdownText
              markdown={document.markdown}
              courseId={document.course_id}
              slug={document.slug}
              highlight={section ?? null}
              onHighlightLayout={y => scroll.current?.scrollTo({ y: Math.max(0, sheetTop.current + y - theme.space.lg), animated: false })}
            />
          </PaperSheet>
        </View>
      </ScrollView>
    </>
  )
}
