// The editor of a course document: the whole Markdown text, replaced with `PUT`. What is typed
// is kept outside the screen (lib/unsavedEdits) so a 401 does not lose it; «Сохранить» stands in
// the header while editing, where the keyboard cannot cover it.
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'

import { usePutMaterial } from '@/api/queries'
import type { DocumentContent } from '@/api/types'
import { forgetEdit, recallEdit, rememberEdit } from '@/lib/unsavedEdits'
import { useTheme } from '@/theme'
import { Button, DiscardEditNotice, Notice, TextField, useHeaderAction } from '@/ui'

export function DocumentEditor({ document, onSaved, onClose }: { document: DocumentContent; onSaved: () => void; onClose: () => void }) {
  const theme = useTheme()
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
    if (put.isPending) return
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

  useHeaderAction({ testID: 'header-save', label: 'Сохранить', onPress: save, isLoading: put.isPending })

  return (
    <KeyboardAwareScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl }}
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
      {isConfirmingCancel ? <DiscardEditNotice onDiscard={cancel} onKeepEditing={() => setIsConfirmingCancel(false)} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
        <Button label="Сохранить" isLoading={put.isPending} onPress={save} />
        {!isConfirmingCancel ? <Button label="Отменить правку" variant="secondary" disabled={put.isPending} onPress={cancel} /> : null}
      </View>
    </KeyboardAwareScrollView>
  )
}
