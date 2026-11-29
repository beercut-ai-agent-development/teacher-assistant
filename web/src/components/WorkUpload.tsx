// The upload of a student work: a .sql or .txt file up to 64 KiB, or the text pasted whole, sent
// to `POST /api/submissions`. A work over the limit is refused before anything is sent. Used by
// «Работы» and by «Прикрепить работу» in the conversation.
import { useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { FileInput } from '@astryxdesign/core/FileInput'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { SUBMISSION_MAX_BYTES, useUploadSubmission } from '../api/queries'
import type { SubmissionInfo } from '../api/types'

type UploadMode = 'file' | 'text'

const TOO_LARGE = 'Файл больше 64 КБ: такую работу сервер не примет.'
const TEXT_TOO_LARGE = 'Текст больше 64 КБ: такую работу сервер не примет.'

const utf8Size = (text: string) => new TextEncoder().encode(text).length

export interface WorkUploadProps {
  /** Called with the stored work after a successful upload; the fields are emptied. */
  onUploaded: (work: SubmissionInfo) => void
  /** Called when the teacher changes the file or the text, e.g. to hide an earlier result. */
  onEdit?: () => void
  /** The text of the send button. */
  submitLabel?: string
  /** Distinguishes the tab panel when two uploads are on one page. */
  panelId: string
}

export function WorkUpload({ onUploaded, onEdit, submitLabel = 'Загрузить', panelId }: WorkUploadProps) {
  const upload = useUploadSubmission()
  const [mode, setMode] = useState<UploadMode>('file')
  const [file, setFile] = useState<File | null>(null)
  const [text, setText] = useState('')
  const [name, setName] = useState('')

  const fileTooLarge = file !== null && file.size > SUBMISSION_MAX_BYTES
  const textTooLarge = mode === 'text' && utf8Size(text) > SUBMISSION_MAX_BYTES
  const canSend = mode === 'file' ? file !== null && !fileTooLarge : text.trim() !== '' && !textTooLarge

  const send = () => {
    if (!canSend || upload.isPending) return
    upload.mutate(mode === 'file' && file ? { file } : { text, name: name.trim() || undefined }, {
      onSuccess: info => {
        setFile(null)
        setText('')
        setName('')
        onUploaded(info)
      },
    })
  }

  return (
    <VStack gap={4}>
      <TabList role="tablist" value={mode} onChange={value => setMode(value as UploadMode)}>
        <Tab value="file" label="Файл" panelId={panelId} />
        <Tab value="text" label="Вставить текст" panelId={panelId} />
      </TabList>
      <VStack id={panelId} role="tabpanel" aria-label={mode === 'file' ? 'Файл' : 'Вставить текст'} gap={4}>
        {mode === 'file' ? (
          <FileInput
            label="Файл работы"
            mode="dropzone"
            accept=".sql,.txt,text/plain"
            value={file}
            onChange={value => {
              upload.reset()
              onEdit?.()
              setFile(Array.isArray(value) ? (value[0] ?? null) : value)
            }}
            placeholder="Перетащите файл сюда или выберите его"
            status={fileTooLarge ? { type: 'error', message: TOO_LARGE } : undefined}
            width="100%"
          />
        ) : (
          <VStack gap={4}>
            <TextArea
              label="Текст работы"
              value={text}
              onChange={value => {
                upload.reset()
                onEdit?.()
                setText(value)
              }}
              rows={10}
              hasSpellCheck={false}
              status={textTooLarge ? { type: 'error', message: TEXT_TOO_LARGE } : undefined}
              width="100%"
            />
            <TextInput
              label="Имя работы"
              isOptional
              description="Например, ivanov-practice4.sql. Без имени работа сохранится как submission.sql."
              value={name}
              onChange={setName}
              width={360}
            />
          </VStack>
        )}
        {upload.error && <Banner status="error" title="Работа не загружена" description={upload.error.message} />}
        <HStack>
          <Button label={submitLabel} variant="primary" isDisabled={!canSend} isLoading={upload.isPending} onClick={send} />
        </HStack>
      </VStack>
    </VStack>
  )
}
