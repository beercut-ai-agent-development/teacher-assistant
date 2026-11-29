// «Вставить текст»: a work pasted as text, with an optional name. The size in UTF-8 is shown as
// the teacher types; the server decides what it accepts and its sentence is shown as given.
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SUBMISSION_MAX_BYTES, useUploadSubmission } from '@/api/queries'
import { openChatWithWork } from '@/lib/attachedWork'
import { formatBytes } from '@/lib/format'
import { forgetEdit, recallEdit, rememberEdit } from '@/lib/unsavedEdits'
import { useTheme } from '@/theme'
import { Button, Notice, TextField } from '@/ui'

const KEY = 'submission:paste'

const utf8Size = (text: string) => new TextEncoder().encode(text).length

export default function PasteSubmissionScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const upload = useUploadSubmission()
  const [form, setForm] = useState(() => recallEdit<{ text: string; name: string }>(KEY) ?? { text: '', name: '' })
  const size = utf8Size(form.text)

  useEffect(() => {
    if (form.text || form.name) rememberEdit(KEY, form)
    else forgetEdit(KEY)
  }, [form])

  const send = () => {
    if (!form.text.trim() || upload.isPending) return
    upload.mutate(
      { text: form.text, name: form.name.trim() || undefined },
      {
        onSuccess: () => {
          forgetEdit(KEY)
          setForm({ text: '', name: '' })
        },
      },
    )
  }

  return (
    <KeyboardAwareScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ padding: theme.space.lg, gap: theme.space.lg, paddingBottom: insets.bottom + theme.space.xxl }}
      bottomOffset={theme.touchTarget * 2 + theme.space.xl}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive">
      <TextField
        label="Текст работы"
        value={form.text}
        onChangeText={text => {
          upload.reset()
          setForm(previous => ({ ...previous, text }))
        }}
        multiline
        isMono
        minHeight={240}
        maxHeight={440}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        hint={`${formatBytes(size)} из ${formatBytes(SUBMISSION_MAX_BYTES)}`}
      />
      <TextField
        label="Имя работы, необязательно"
        value={form.name}
        onChangeText={name => setForm(previous => ({ ...previous, name }))}
        hint="Например, ivanov-practice4.sql. Без имени работа сохранится как submission.sql."
        autoCapitalize="none"
        autoCorrect={false}
      />
      {upload.error ? <Notice tone="error" title="Работа не загружена" description={upload.error.message} testID="upload-error" /> : null}
      {upload.data ? (
        <Notice tone="success" title={`Загружено: ${upload.data.name}`} description={formatBytes(upload.data.size)}>
          <Button label="Проверить в чате" variant="secondary" onPress={() => upload.data && openChatWithWork(upload.data.id)} />
          <Button label="К списку работ" variant="ghost" onPress={() => router.back()} />
        </Notice>
      ) : null}
      <View>
        <Button label="Загрузить" isLoading={upload.isPending} disabled={!form.text.trim()} onPress={send} />
      </View>
    </KeyboardAwareScrollView>
  )
}
