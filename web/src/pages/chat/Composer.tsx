// The composer: multi-line text (Enter sends, Shift+Enter makes a new line), «Прикрепить работу»
// (a file or pasted text, uploaded to «Работы» and shown as a chip), the presentation template,
// and the send button, which shows a working state while a turn runs. The text and the attached
// work live in the session's draft store, so they survive a turn, a 401 and the next sign-in.
import { useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import {
  ChatComposer,
  ChatComposerInput,
  ChatSendButton,
  type ChatComposerInputHandle,
} from '@astryxdesign/core/Chat'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { Selector, SelectorOption } from '@astryxdesign/core/Selector'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Token } from '@astryxdesign/core/Token'
import { PaperAirplaneIcon, PaperClipIcon, PresentationChartBarIcon } from '@heroicons/react/24/outline'
import { useSubmissions } from '../../api/queries/submissions'
import { formatBytes, formatLogTime } from '../../app/format'
import { WorkUpload } from '../../components/WorkUpload'
import { PHONE_QUERY, useMediaPreference } from '../../motion/useMediaPreference'
import { readDraft, useComposerDraft, writeDraft, type AttachedWork } from './composerDraft'
import { TEMPLATE_LABELS, type PresentationTemplate } from './templates'

export interface ComposerProps {
  teacherId: string | null
  /** A turn is running: the text stays editable, sending waits. */
  isBusy: boolean
  /** Sending is not possible yet (the conversation is still loading). */
  isDisabled?: boolean
  onSend: (text: string, attachment: AttachedWork | null) => void
  template: PresentationTemplate
  onTemplateChange: (template: PresentationTemplate) => void
  /** A failed turn: what happened, shown under the composer. */
  error?: string | null
  placeholder?: string
  inputRef?: Ref<ChatComposerInputHandle>
  /** Roomier composer for the empty conversation. */
  isLanding?: boolean
}

function AttachDialog({ isOpen, onClose, onAttached }: { isOpen: boolean; onClose: () => void; onAttached: (work: AttachedWork) => void }) {
  const [chooseExisting, setChooseExisting] = useState(false)
  const [existingId, setExistingId] = useState<string | null>(null)
  const submissions = useSubmissions(isOpen && chooseExisting)
  const existing = submissions.data?.submissions.find(work => work.id === existingId)
  const close = () => {
    setChooseExisting(false)
    setExistingId(null)
    onClose()
  }
  return (
    <Dialog isOpen={isOpen} onOpenChange={open => !open && close()} purpose="form" width={560}>
      <Layout
        header={<DialogHeader title="Прикрепить работу" subtitle="Работа сохранится в разделе «Работы» и уйдёт с вашим следующим сообщением." onOpenChange={open => !open && close()} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Text type="supporting" color="secondary">
                Файл .sql или .txt до 64 КБ в кодировке UTF-8, или текст работы целиком.
              </Text>
              <Button label={chooseExisting ? 'Загрузить новую работу' : 'Выбрать загруженную работу'}
                variant="secondary" onClick={() => setChooseExisting(value => !value)} />
              {chooseExisting && (
                <VStack gap={2}>
                  <Selector label="Работа для проверки" indicatorPosition="start" value={existingId ?? ''}
                    options={(submissions.data?.submissions ?? []).map(work => ({
                      value: work.id,
                      // Two uploads of one file differ by when they were made.
                      label: `${work.name}, ${formatLogTime(work.created_at)}`,
                    }))}
                    onChange={value => setExistingId(value || null)} />
                  {submissions.isError && <Banner status="error" title="Не удалось загрузить список работ." />}
                  {submissions.isSuccess && !submissions.data.submissions.length && <Text>Загруженных работ пока нет.</Text>}
                  <Button label="Прикрепить выбранную работу" isDisabled={!existing} onClick={() => {
                    if (existing) {
                      onAttached(existing)
                      close()
                    }
                  }} />
                </VStack>
              )}
              {isOpen && !chooseExisting && (
                <WorkUpload
                  panelId="chat-attach-panel"
                  submitLabel="Прикрепить"
                  onUploaded={work => onAttached({ id: work.id, name: work.name, size: work.size })}
                />
              )}
            </VStack>
          </LayoutContent>
        }
      />
    </Dialog>
  )
}

export function Composer({
  teacherId,
  isBusy,
  isDisabled = false,
  onSend,
  template,
  onTemplateChange,
  error,
  placeholder = 'Напишите помощнику',
  inputRef,
  isLanding = false,
}: ComposerProps) {
  const [draft] = useComposerDraft(teacherId)
  const [isAttaching, setIsAttaching] = useState(false)
  const isPhone = useMediaPreference(PHONE_QUERY)
  const ownInput = useRef<ChatComposerInputHandle>(null)
  const handle = (inputRef ?? ownInput) as React.RefObject<ChatComposerInputHandle | null>

  // Always from the store, not from this render: a send clears the attachment and the text in the
  // same moment, and neither write may bring back what the other removed.
  const setText = (text: string) => writeDraft(teacherId, { ...readDraft(teacherId), text })
  const setAttachment = (attachment: AttachedWork | null) => writeDraft(teacherId, { ...readDraft(teacherId), attachment })

  // While a turn runs, Enter does not send (Shift+Enter still makes a new line).
  const onKeyDown = (event: KeyboardEvent) => {
    if (isBusy && event.key === 'Enter' && !event.shiftKey) event.preventDefault()
  }

  const attachment = draft.attachment
  const touchTarget = isPhone ? { minWidth: 'var(--spacing-11)', minHeight: 'var(--spacing-11)' } : undefined
  return (
    <>
      <ChatComposer
        className="reload-composer"
        data-thinking={isBusy ? '' : undefined}
        value={draft.text}
        onChange={setText}
        onSubmit={text => {
          if (isBusy || isDisabled) return
          onSend(text, readDraft(teacherId).attachment)
        }}
        isDisabled={isDisabled}
        density={isLanding ? 'spacious' : 'balanced'}
        placeholder={placeholder}
        status={error ? { type: 'error', message: error } : undefined}
        input={
          <ChatComposerInput
            handleRef={inputRef ?? ownInput}
            label="Сообщение помощнику"
            onKeyDown={onKeyDown}
            hasHistory={false}
          />
        }
        headerContext={
          attachment ? (
            // Beside «Прикрепить работу»: the one work that goes with the next message.
            <Token
              label={attachment.name}
              icon={<Icon icon={PaperClipIcon} size="sm" />}
              description={`Работа, ${formatBytes(attachment.size)}: уйдёт с этим сообщением`}
              onRemove={() => setAttachment(null)}
            />
          ) : undefined
        }
        footerActions={
          <HStack gap={1} wrap="wrap">
          <Button
            label="Прикрепить работу"
            style={touchTarget}
            variant="ghost"
            size="sm"
            icon={<Icon icon={PaperClipIcon} size="sm" />}
            isIconOnly={isPhone}
            onClick={() => setIsAttaching(true)}
          />
          <Selector
            controlClassName="reload-toolbar-select"
            label="Шаблон слайдов"
            isLabelHidden
            size="sm"
            variant="secondary"
            indicatorPosition="start"
            startIcon={PresentationChartBarIcon}
            value={template}
            options={(Object.keys(TEMPLATE_LABELS) as PresentationTemplate[]).map(value => ({
              value, label: TEMPLATE_LABELS[value],
            }))}
            // On a phone only the word that differs is shown (the icon says «slides»); the field's
            // accessible name stays «Шаблон слайдов».
            renderValue={option => <SelectorOption label={isPhone ? option.label : `Слайды: ${option.label}`} />}
            onChange={value => {
              if (value === 'sage' || value === 'midnight') onTemplateChange(value)
            }}
          />
          </HStack>
        }
        sendButton={
          isBusy ? (
            <Button
              label="Помощник отвечает"
              style={touchTarget}
              variant="primary"
              size="sm"
              isIconOnly
              icon={<Icon icon={PaperAirplaneIcon} size="sm" />}
              isLoading
            />
          ) : isPhone ? <ChatSendButton style={touchTarget} /> : undefined
        }
      />
      <AttachDialog
        isOpen={isAttaching}
        onClose={() => setIsAttaching(false)}
        onAttached={work => {
          setAttachment(work)
          setIsAttaching(false)
          handle.current?.focus()
        }}
      />
    </>
  )
}
