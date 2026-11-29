// One course document: the reading view (Markdown on a paper sheet) and «Изменить», which edits
// the whole Markdown text (`PUT`). A link with `?section=` marks that section with the highlighter
// and scrolls to it.
import { Stack, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { AccessibilityInfo, ScrollView, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ApiError, isSourceUnavailable } from '@/api/errors'
import { useMaterial, useMe, usePutMaterial } from '@/api/queries'
import type { DocumentContent } from '@/api/types'
import { courseTitle, MarkdownText } from '@/components'
import { documentKindLabel } from '@/lib/labels'
import { forgetEdit, recallEdit, rememberEdit } from '@/lib/unsavedEdits'
import { useTheme } from '@/theme'
import { AppText, Button, EmptyView, ErrorView, LoadingView, Notice, PaperSheet, TextField } from '@/ui'

function DocumentEditor({ document, onSaved, onClose }: { document: DocumentContent; onSaved: () => void; onClose: () => void }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const key = `material:${document.course_id}/${document.slug}`
  const [markdown, setMarkdown] = useState(() => recallEdit<string>(key) ?? document.markdown)
  const [isConfirmingCancel, setIsConfirmingCancel] = useState(false)
  const put = usePutMaterial()
  const isDirty = markdown !== document.markdown

  useEffect(() => {
    if (isDirty) rememberEdit(key, markdown)
    else forgetEdit(key)
  }, [isDirty, key, markdown])

  const save = () => {
    if (!isDirty) {
      onClose()
      return
    }
    put.mutate(
      { courseId: document.course_id, slug: document.slug, body: { markdown } },
      {
        onSuccess: () => {
          forgetEdit(key)
          onSaved()
        },
      },
    )
  }
  const cancel = () => {
    if (isDirty && !isConfirmingCancel) {
      setIsConfirmingCancel(true)
      return
    }
    forgetEdit(key)
    onClose()
  }

  return (
    <KeyboardAwareScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ padding: theme.space.lg, gap: theme.space.lg, paddingBottom: insets.bottom + theme.space.xxl }}
      bottomOffset={theme.space.xl}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive">
      <TextField
        label="Текст документа"
        hint="Markdown. Сохранение заменяет весь документ; помощник сразу ищет по новому тексту."
        value={markdown}
        onChangeText={value => {
          setMarkdown(value)
          setIsConfirmingCancel(false)
        }}
        multiline
        isMono
        minHeight={320}
        maxHeight={520}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
      />
      {put.error ? <Notice tone="error" title="Не сохранено" description={put.error.message} /> : null}
      {isConfirmingCancel ? (
        <Notice tone="error" title="Отменить правку?" description="Изменения, которые вы не сохранили, пропадут.">
          <Button label="Отменить правку" variant="danger" onPress={cancel} />
          <Button label="Продолжить правку" variant="secondary" onPress={() => setIsConfirmingCancel(false)} />
        </Notice>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
        <Button label="Сохранить" isLoading={put.isPending} onPress={save} />
        {!isConfirmingCancel ? <Button label="Отменить правку" variant="secondary" disabled={put.isPending} onPress={cancel} /> : null}
      </View>
    </KeyboardAwareScrollView>
  )
}

export default function DocumentScreen() {
  const { courseId, slug, section } = useLocalSearchParams<{ courseId: string; slug: string; section?: string }>()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const doc = useMaterial(courseId, slug)
  const me = useMe()
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [isSaved, setIsSaved] = useState(false)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const sheetTop = useRef(0)

  const header = (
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
            AccessibilityInfo.announceForAccessibility('Сохранено')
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
        contentContainerStyle={{ padding: theme.space.lg, gap: theme.space.md, paddingBottom: insets.bottom + theme.space.xxl }}>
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
