// The editor of a draft: title, text, group and deadline. Only changed fields are sent; a server
// message about one field is shown at that field. Leaving with unsaved changes asks first.
import { useEffect, useRef, useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { DateTimeInput, type ISODateTimeString } from '@astryxdesign/core/DateTimeInput'
import { Selector } from '@astryxdesign/core/Selector'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { ApiError } from '../../api/client'
import { usePatchDraft } from '../../api/queries'
import type { Draft, DraftPatch } from '../../api/types'
import { fromDateTimeField, toDateTimeField } from '../../app/format'
import { useUnsavedChanges, type EditState } from '../useUnsavedChanges'

const NO_GROUP = 'none'
const FIELDS = ['title', 'body', 'group_id', 'deadline']

export interface DraftEditorProps {
  draft: Draft
  groups: string[]
  /** The stand's UTC offset written back with the deadline («+09:00»). */
  offset: string
  onSaved: (draft: Draft) => void
  onClose: () => void
  /**
   * Told whether the fields hold unsaved changes or a save in flight; 'clean' once a save has landed
   * (before `onSaved`), 'closed' when the editor goes away. Pass a stable function (a state setter).
   */
  onEditStateChange?: (state: EditState) => void
}

export function DraftEditor({ draft, groups, offset, onSaved, onClose, onEditStateChange }: DraftEditorProps) {
  const current = draft.current
  const [title, setTitle] = useState(current.title)
  const [body, setBody] = useState(current.body)
  const [group, setGroup] = useState<string | null>(current.group_id)
  const [deadline, setDeadline] = useState<string | null>(current.deadline)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const patch = usePatchDraft(draft.id)
  // The saved draft, held for one commit: the editor first renders the save as landed, so a request
  // that waited for it is carried out, and only then reports it (`onSaved` closes the editor).
  const [saved, setSaved] = useState<Draft | null>(null)

  const changes: DraftPatch = {}
  if (title !== current.title) changes.title = title
  if (body !== current.body) changes.body = body
  if (group !== current.group_id) changes.group_id = group
  if (deadline !== current.deadline) changes.deadline = deadline
  const editState: EditState = saved
    ? 'clean'
    : patch.isPending
      ? 'saving'
      : Object.keys(changes).length > 0
        ? 'dirty'
        : 'clean'
  const { guard, dialog } = useUnsavedChanges(editState)

  useEffect(() => {
    onEditStateChange?.(editState)
  }, [editState, onEditStateChange])
  useEffect(() => () => onEditStateChange?.('closed'), [onEditStateChange])
  const latestOnSaved = useRef(onSaved)
  useEffect(() => {
    latestOnSaved.current = onSaved
  })
  useEffect(() => {
    if (saved) latestOnSaved.current(saved)
  }, [saved])

  const groupOptions = [
    ...(current.group_id === null ? [{ value: NO_GROUP, label: 'Не выбрана' }] : []),
    ...[...new Set([...groups, ...(current.group_id ? [current.group_id] : [])])].map(g => ({ value: g, label: g })),
  ]

  const save = () => {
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
      onSuccess: setSaved,
      onError: error => {
        const field = error instanceof ApiError ? error.details.field : undefined
        if (typeof field === 'string' && FIELDS.includes(field)) setFieldErrors({ [field]: error.message })
        else setFormError(error.message)
      },
    })
  }

  const status = (field: string) => (fieldErrors[field] ? { type: 'error' as const, message: fieldErrors[field] } : undefined)

  return (
    <VStack gap={4}>
      <TextInput label="Заголовок" value={title} onChange={setTitle} status={status('title')} width="100%" />
      <TextArea label="Текст" value={body} onChange={setBody} rows={14} status={status('body')} width="100%" />
      <HStack gap={4} wrap="wrap" vAlign="end">
        <Selector
          indicatorPosition="start"
          label="Группа"
          options={groupOptions}
          value={group ?? NO_GROUP}
          onChange={value => setGroup(value && value !== NO_GROUP ? value : null)}
          status={status('group_id')}
          width={200}
        />
        <HStack gap={2} vAlign="end" wrap="wrap">
          <DateTimeInput
            label="Срок сдачи"
            description="Время стенда"
            value={toDateTimeField(deadline) as ISODateTimeString | undefined}
            onChange={value => setDeadline(value ? fromDateTimeField(value, offset) : null)}
            hourFormat="24h"
            weekStartsOn="mon"
            status={status('deadline')}
          />
          <Button label="Убрать срок" variant="ghost" isDisabled={deadline === null} onClick={() => setDeadline(null)} />
        </HStack>
      </HStack>
      {deadline === null && <Text color="secondary">Срок не задан</Text>}
      {formError && <Banner status="error" title="Не сохранено" description={formError} />}
      <HStack gap={2} wrap="wrap">
        <Button label="Сохранить" variant="primary" isLoading={patch.isPending} onClick={save} />
        <Button label="Отменить правку" isDisabled={patch.isPending} onClick={() => guard(onClose)} />
      </HStack>
      {dialog}
    </VStack>
  )
}
