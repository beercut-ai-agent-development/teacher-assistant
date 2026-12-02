// The editor of a draft: title, text, group and deadline. Only changed fields are sent; a server
// message about one field is shown at that field. What is typed is kept outside the screen
// (lib/unsavedEdits), so a 401 or a step back does not lose it; reopening the editor restores it.
import { usePreventRemove } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'

import { ApiError } from '@/api/errors'
import { usePatchDraft } from '@/api/queries'
import type { Draft, DraftPatch } from '@/api/types'
import { fromDeadlineField, toDeadlineField } from '@/lib/deadline'
import { forgetEdit, recallEdit, rememberEdit } from '@/lib/unsavedEdits'
import { useTheme } from '@/theme'
import { AppText, Button, Chip, DiscardEditNotice, Notice, TextField, useAnnouncement, useHeaderAction } from '@/ui'

const FIELDS = ['title', 'body', 'group_id', 'deadline'] as const
type Field = (typeof FIELDS)[number]

interface Form {
  title: string
  body: string
  group: string | null
  deadline: string
}

export const editKey = (draft: Draft) => `draft:${draft.id}:v${draft.current.version}`

/** Two deadlines are the same when they name the same instant, however the string is written. */
export function sameDeadline(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const [x, y] = [Date.parse(a), Date.parse(b)]
  return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y
}

export interface DraftEditorProps {
  draft: Draft
  /** Groups of the draft's course, from `GET /api/me`. */
  groups: string[]
  /** The stand's UTC offset written back with the deadline («+09:00»). */
  offset: string
  onSaved: (draft: Draft) => void
  onClose: () => void
}

// The version the editor opened is pinned: every change is measured against it, and when the
// draft moves on elsewhere (the chat can change it) nothing is saved over the newer version.

/** The field a server error names: `details.field`, or the first `details.fields[].loc`. */
function fieldOf(error: unknown): Field | null {
  if (!(error instanceof ApiError)) return null
  const named = error.details.field
  if (typeof named === 'string' && (FIELDS as readonly string[]).includes(named)) return named as Field
  const fields = error.details.fields
  if (Array.isArray(fields)) {
    for (const entry of fields) {
      const loc = (entry as { loc?: unknown[] }).loc
      const name = Array.isArray(loc) ? loc[loc.length - 1] : null
      if (typeof name === 'string' && (FIELDS as readonly string[]).includes(name)) return name as Field
    }
  }
  return null
}

export function DraftEditor({ draft, groups, offset, onSaved, onClose }: DraftEditorProps) {
  const theme = useTheme()
  const [opened] = useState(draft)
  const current = opened.current
  const key = editKey(opened)
  const hasMoved = draft.current.version !== current.version
  const initial: Form = { title: current.title, body: current.body, group: current.group_id, deadline: toDeadlineField(current.deadline) }
  const restored = recallEdit<Form>(key)
  const [form, setForm] = useState<Form>(restored ?? initial)
  const [wasRestored] = useState(Boolean(restored))
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)
  // Each «Сохранить» may meet a field's error in the same words: it is told again.
  const [saves, setSaves] = useState(0)
  useAnnouncement(fieldErrors.group_id && `Группа: ${fieldErrors.group_id}`, saves)
  const [isConfirmingCancel, setIsConfirmingCancel] = useState(false)
  const patch = usePatchDraft(draft.id)
  // Leaving while the save is in flight («Назад» or the swipe back, to the chat or the list) waits for
  // it: the step back goes on once the save lands and is dropped when it fails, so the editor stays
  // with the error and the typed text. Nothing asks about changes that are being saved.
  const leaveAfterSave = useRef<(() => void) | null>(null)
  usePreventRemove(patch.isPending, ({ repeat }) => {
    leaveAfterSave.current = repeat
  })

  const deadline = fromDeadlineField(form.deadline, offset)
  const changes: DraftPatch = {}
  if (form.title !== current.title) changes.title = form.title
  if (form.body !== current.body) changes.body = form.body
  if (form.group !== current.group_id) changes.group_id = form.group
  if (deadline.ok && !sameDeadline(deadline.iso, current.deadline)) changes.deadline = deadline.iso
  const isDirty = Object.keys(changes).length > 0 || !deadline.ok

  useEffect(() => {
    if (isDirty) rememberEdit(key, form)
    else forgetEdit(key)
  }, [form, isDirty, key])

  const update = (patchForm: Partial<Form>) => {
    setForm(previous => ({ ...previous, ...patchForm }))
    setIsConfirmingCancel(false)
  }

  const groupOptions = [...new Set([...groups, ...(current.group_id ? [current.group_id] : [])])]

  const save = () => {
    if (hasMoved || patch.isPending) return
    setSaves(count => count + 1)
    if (!deadline.ok) {
      setFieldErrors({ deadline: deadline.message })
      return
    }
    if (!Object.keys(changes).length) {
      onClose()
      return
    }
    if (changes.title !== undefined && !changes.title?.trim()) {
      setFieldErrors({ title: 'Заголовок не может быть пустым.' })
      return
    }
    setFieldErrors({})
    setFormError(null)
    patch.mutate(changes, {
      onSuccess: saved => {
        forgetEdit(key)
        onSaved(saved)
        const leave = leaveAfterSave.current
        leaveAfterSave.current = null
        leave?.()
      },
      onError: error => {
        leaveAfterSave.current = null
        const field = fieldOf(error)
        const message = error instanceof Error ? error.message : 'Запрос не выполнен.'
        if (field) setFieldErrors({ [field]: message })
        else setFormError(message)
      },
    })
  }

  const cancel = () => {
    if (isDirty && !isConfirmingCancel) {
      setIsConfirmingCancel(true)
      return
    }
    forgetEdit(key)
    onClose()
  }

  useHeaderAction({ testID: 'header-save', label: 'Сохранить', onPress: save, isLoading: patch.isPending, disabled: hasMoved })

  return (
    <View style={{ gap: theme.space.lg }} testID="draft-editor">
      {hasMoved ? (
        <Notice
          tone="error"
          title="Черновик изменился, пока вы его правили"
          description={`Сейчас версия ${draft.current.version}. Ваша правка не сохранена поверх неё: её текст остался в полях ниже, его можно скопировать.`}>
          <Button
            label="Открыть актуальную версию"
            variant="secondary"
            onPress={() => {
              forgetEdit(key)
              onClose()
            }}
          />
        </Notice>
      ) : null}
      {wasRestored ? (
        <Notice tone="info" title="Восстановлена несохранённая правка" description="Текст, который вы набирали, на месте. Сохраните его или отмените правку." />
      ) : null}
      <TextField label="Заголовок" value={form.title} onChangeText={title => update({ title })} error={fieldErrors.title} errorAsked={saves} returnKeyType="next" />
      <TextField
        label="Текст"
        value={form.body}
        onChangeText={body => update({ body })}
        error={fieldErrors.body}
        errorAsked={saves}
        multiline
        minHeight={220}
        maxHeight={420}
        autoCorrect
      />
      <View style={{ gap: theme.space.xs }}>
        <AppText variant="label">Группа</AppText>
        <View accessibilityRole="radiogroup" accessibilityLabel="Группа" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
          {current.group_id === null ? (
            <Chip label="Не выбрана" isSelected={form.group === null} onPress={() => update({ group: null })} />
          ) : null}
          {groupOptions.map(group => (
            <Chip key={group} label={group} isSelected={form.group === group} onPress={() => update({ group })} />
          ))}
        </View>
        {fieldErrors.group_id ? (
          <AppText variant="caption" tone="redPen" accessibilityRole="alert" accessibilityLiveRegion="polite">
            {fieldErrors.group_id}
          </AppText>
        ) : null}
      </View>
      <View style={{ gap: theme.space.sm }}>
        <TextField
          label="Срок сдачи"
          value={form.deadline}
          onChangeText={value => update({ deadline: value })}
          placeholder="06.12.2026 18:00"
          hint={form.deadline.trim() ? 'Время стенда, ДД.ММ.ГГГГ ЧЧ:ММ' : 'Срок не задан'}
          error={fieldErrors.deadline}
          errorAsked={saves}
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
        />
        <Button label="Убрать срок" variant="ghost" disabled={!form.deadline} onPress={() => update({ deadline: '' })} />
      </View>
      {formError ? <Notice tone="error" title="Не сохранено" description={formError} /> : null}
      {isConfirmingCancel ? <DiscardEditNotice onDiscard={cancel} onKeepEditing={() => setIsConfirmingCancel(false)} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
        <Button label="Сохранить" isLoading={patch.isPending} disabled={hasMoved} onPress={save} />
        {!isConfirmingCancel ? <Button label="Отменить правку" variant="secondary" disabled={patch.isPending} onPress={cancel} /> : null}
      </View>
    </View>
  )
}
