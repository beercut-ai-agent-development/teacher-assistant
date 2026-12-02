// A prepared publication: what the students will see (course, group, title, deadline, the text as
// a sheet) with «Подтвердить публикацию» and «Отменить», and the result the server returned. Used
// by the draft sheet and, in the conversation, as the card of a reply and in the side panel.
//
// The result is shown only from the server's answer: «Опубликовано» needs the record the confirm
// call returned; `created: false` says the version was already published; `409 stale_confirmation`
// says the version is outdated and offers the current one; `403 publish_forbidden` says the role
// may not publish. A second click while the confirmation is in flight sends nothing.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Heading } from '@astryxdesign/core/Heading'
import { Link } from '@astryxdesign/core/Link'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { useAnnounce } from '@astryxdesign/core/hooks'
import { ApiError } from '../api/client'
import { useCancelPreview, useConfirmPreview } from '../api/queries'
import type { Preview, Publication } from '../api/types'
import { formatDayTime } from '../app/format'
import { DRAFT_KIND_LABELS } from '../app/labels'
import { draftHref } from '../app/links'
import { useThemeMode } from '../app/theme-mode'
import { palette } from '../motion/palette'
import { useStampEntrance } from '../motion/stamp'
import { PHONE_QUERY, useMediaPreference, usePrefersReducedMotion } from '../motion/useMediaPreference'
import ClickSpark from '../reactbits/ClickSpark/ClickSpark'
import { PlainText } from './PlainText'
import { PublicationStepper, type PublicationStage } from './PublicationStepper'
import { Sheet } from './Sheet'

/** What the server answered for this preview. */
export type PreviewOutcome =
  | { kind: 'published'; publication: Publication; created: boolean }
  /** The preview was confirmed earlier (a reloaded conversation); the record is not at hand. */
  | { kind: 'confirmed-earlier' }
  | { kind: 'stale'; draftId: string; currentVersion: number | null }
  | { kind: 'forbidden'; message: string }
  | { kind: 'cancelled' }

export interface PreviewCardProps {
  preview: Preview
  /**
   * After `409 stale_confirmation`, «Показать актуальную версию» calls this with the draft id.
   * Without it the button opens the draft at `/drafts/{id}`.
   */
  onShowCurrentVersion?: (draftId: string) => void
  /** Called once with the server's answer, e.g. to refresh what surrounds the card. */
  onOutcome?: (outcome: PreviewOutcome) => void
  /** The four steps above the card; on by default. */
  hasStepper?: boolean
  /** Tighter layout for a side panel about 420 px wide. */
  isCompact?: boolean
  /** Level of the title heading in the document outline. */
  headingLevel?: 2 | 3 | 4 | 5
  /**
   * What the server says of the preview now, read by the caller (`GET /api/previews/{id}`):
   * shown without buttons. An outcome of the teacher's own action on this card comes first.
   */
  settled?: PreviewOutcome | null
  /** False while the caller is still reading the preview's state: no buttons are offered yet. */
  isActionable?: boolean
  /** The read of the state failed: the text stays in view, without buttons and without «Проверяю…». */
  isUnchecked?: boolean
}

/** What a screen reader hears when the server settled the preview. */
function announcement(outcome: PreviewOutcome): [string, 'polite' | 'assertive'] {
  switch (outcome.kind) {
    case 'published':
      return [
        outcome.created
          ? `Опубликовано. Запись в журнале: ${outcome.publication.id}.`
          : `Эта версия уже опубликована. Запись в журнале: ${outcome.publication.id}.`,
        'polite',
      ]
    case 'confirmed-earlier':
      return ['Эта версия уже опубликована.', 'polite']
    case 'stale':
      return ['Версия устарела: текст меняли или публикацию отменили. Ничего не опубликовано.', 'assertive']
    case 'forbidden':
      return [`Нет права публиковать. ${outcome.message} Ничего не опубликовано.`, 'assertive']
    case 'cancelled':
      return ['Публикация отменена. Ничего не опубликовано.', 'polite']
  }
}

function initialOutcome(preview: Preview): PreviewOutcome | null {
  switch (preview.status) {
    case 'confirmed':
      return { kind: 'confirmed-earlier' }
    case 'cancelled':
      return { kind: 'cancelled' }
    case 'stale':
      return { kind: 'stale', draftId: preview.draft_id, currentVersion: null }
    default:
      return null
  }
}

function stageOf(outcome: PreviewOutcome | null, failed: boolean): PublicationStage {
  if (!outcome) return failed ? 'failed' : 'confirmation'
  switch (outcome.kind) {
    case 'published':
    case 'confirmed-earlier':
      return 'published'
    case 'stale':
      return 'stale'
    case 'forbidden':
      return 'forbidden'
    case 'cancelled':
      return 'cancelled'
  }
}

function PublishedResult({
  outcome,
  stampKey,
}: {
  outcome: Extract<PreviewOutcome, { kind: 'published' | 'confirmed-earlier' }>
  /** The record of the teacher's own confirmation on this card: its stamp presses in once. */
  stampKey: string | null
}) {
  const stampRef = useRef<HTMLElement>(null)
  useStampEntrance(stampRef, outcome.kind === 'published' ? stampKey : null)
  const journal = <Link href="/publications">Открыть журнал публикаций</Link>
  if (outcome.kind === 'confirmed-earlier') {
    return (
      <Banner
        status="success"
        title="Эта версия уже опубликована"
        description="Запись смотрите в журнале публикаций."
        endContent={journal}
      />
    )
  }
  const { publication, created } = outcome
  return (
    <VStack ref={stampRef} data-stamp="">
      <Banner
        status="success"
        title={created ? 'Опубликовано' : 'Эта версия уже опубликована'}
        description={
          <VStack gap={0.5}>
            <Text>Запись в журнале: {publication.id}</Text>
            <Text color="secondary">
              {created
                ? formatDayTime(publication.published_at)
                : `Опубликовано ${formatDayTime(publication.published_at)}. Повтор не создал новую запись.`}
            </Text>
          </VStack>
        }
        endContent={journal}
      />
    </VStack>
  )
}

export function PreviewCard({
  preview,
  onShowCurrentVersion,
  onOutcome,
  hasStepper = true,
  isCompact = false,
  headingLevel = 3,
  settled = null,
  isActionable = true,
  isUnchecked = false,
}: PreviewCardProps) {
  const navigate = useNavigate()
  const { appearance } = useThemeMode()
  const isReduced = usePrefersReducedMotion()
  // On a phone the card is as tight as in a side panel, so the text keeps a readable measure.
  const isPhone = useMediaPreference(PHONE_QUERY)
  const isTight = isCompact || isPhone
  const touchTarget = isPhone ? { minHeight: 'var(--spacing-11)' } : undefined
  const confirm = useConfirmPreview()
  const cancel = useCancelPreview()
  const [outcome, setOutcome] = useState<PreviewOutcome | null>(() => initialOutcome(preview))
  const [failure, setFailure] = useState<{ title: string; description: string } | null>(null)
  // A ref, not state: two clicks in one frame must not both get through.
  const inFlight = useRef(false)
  const announce = useAnnounce()
  const resultRef = useRef<HTMLElement>(null)
  // Counts outcomes from the teacher's actions; each one moves focus to the result.
  const [focusRequest, setFocusRequest] = useState(0)
  // Set by the teacher's own confirmation that created a record: the stamp presses in for it.
  const [stampKey, setStampKey] = useState<string | null>(null)

  // The buttons go away with an outcome, so focus moves to the result that replaced them.
  useEffect(() => {
    if (focusRequest) resultRef.current?.focus()
  }, [focusRequest])

  const settle = (next: PreviewOutcome) => {
    setOutcome(next)
    if (next.kind === 'published' && next.created) setStampKey(next.publication.id)
    setFailure(null)
    setFocusRequest(n => n + 1)
    announce(...announcement(next))
    onOutcome?.(next)
  }

  const fail = (title: string, description: string) => {
    setFailure({ title, description })
    announce(`${title}. ${description}`, 'assertive')
  }

  const handleError = (error: unknown, action: 'confirm' | 'cancel') => {
    if (error instanceof ApiError && error.code === 'stale_confirmation') {
      const version = error.details.current_version
      settle({ kind: 'stale', draftId: preview.draft_id, currentVersion: typeof version === 'number' ? version : null })
    } else if (error instanceof ApiError && error.code === 'publish_forbidden') {
      settle({ kind: 'forbidden', message: error.message })
    } else if (action === 'confirm' && !(error instanceof ApiError && error.isFromServer)) {
      // The request may have reached the server: unknown is not «no».
      fail(
        'Результат неизвестен',
        'Связь с сервером прервалась, и неизвестно, записана ли публикация. Повторите подтверждение: повтор не создаст вторую запись.',
      )
    } else {
      const message = error instanceof Error ? error.message : 'Запрос не выполнен.'
      if (action === 'confirm') fail('Публикация не подтверждена', message)
      else fail('Публикация не отменена', message)
    }
  }

  const run = (action: 'confirm' | 'cancel') => {
    if (inFlight.current || outcome || settled || !isActionable) return
    inFlight.current = true
    setFailure(null)
    const done = () => {
      inFlight.current = false
    }
    if (action === 'confirm') {
      confirm.mutate(preview.id, {
        onSuccess: result => settle({ kind: 'published', publication: result.publication, created: result.created }),
        onError: error => handleError(error, 'confirm'),
        onSettled: done,
      })
    } else {
      cancel.mutate(preview.id, {
        onSuccess: () => settle({ kind: 'cancelled' }),
        onError: error => {
          // Cancelling a confirmed preview answers 409 already_published: it is published, not cancelled.
          if (error instanceof ApiError && error.code === 'already_published') settle({ kind: 'confirmed-earlier' })
          else handleError(error, 'cancel')
        },
        onSettled: done,
      })
    }
  }

  // The teacher's own action on this card first, then what the server says of the preview now.
  const shown = outcome ?? settled

  const showCurrent = (draftId: string) => {
    if (onShowCurrentVersion) onShowCurrentVersion(draftId)
    else void navigate(draftHref(draftId))
  }

  const isBusy = confirm.isPending || cancel.isPending
  const colors = palette[appearance]

  let result = null
  if (shown?.kind === 'published' || shown?.kind === 'confirmed-earlier') {
    result = <PublishedResult outcome={shown} stampKey={stampKey} />
  } else if (shown?.kind === 'stale') {
    result = (
      <Banner
        status="error"
        title="Версия устарела: текст меняли или публикацию отменили"
        description={
          shown.currentVersion !== null
            ? `Актуальная версия — ${shown.currentVersion}. Ничего не опубликовано.`
            : 'Ничего не опубликовано.'
        }
        endContent={
          <Button label="Показать актуальную версию" size="sm" onClick={() => showCurrent(shown.draftId)} />
        }
      />
    )
  } else if (shown?.kind === 'forbidden') {
    result = (
      <Banner status="error" title="Нет права публиковать" description={`${shown.message} Ничего не опубликовано.`} />
    )
  } else if (shown?.kind === 'cancelled') {
    result = (
      <Banner
        status="warning"
        title="Публикация отменена"
        description="Ничего не опубликовано. Чтобы опубликовать, подготовьте предпросмотр заново."
      />
    )
  } else if (failure) {
    result = <Banner status="error" title={failure.title} description={failure.description} />
  }

  return (
    <Card padding={isTight ? 3 : 4} width="100%">
      <VStack role="region" aria-label="Предпросмотр публикации" gap={4}>
        {hasStepper && <PublicationStepper stage={stageOf(shown, Boolean(failure))} isCompact={isCompact} />}
        <MetadataList columns={isTight ? 'single' : 'multi'}>
          <MetadataListItem label="Курс">{preview.course_title}</MetadataListItem>
          <MetadataListItem label="Группа">{preview.group_id}</MetadataListItem>
          <MetadataListItem label="Срок сдачи">
            {preview.deadline ? formatDayTime(preview.deadline) : 'Не задан'}
          </MetadataListItem>
          <MetadataListItem label="Что публикуется">
            {`${DRAFT_KIND_LABELS[preview.kind]}, версия ${preview.version}`}
          </MetadataListItem>
        </MetadataList>
        <Sheet padding={isTight ? 4 : 6}>
          <VStack gap={3}>
            <Heading level={isCompact ? 4 : 3} accessibilityLevel={headingLevel}>
              {preview.title}
            </Heading>
            <PlainText text={preview.body} />
          </VStack>
        </Sheet>
        {result && (
          <VStack data-result="" ref={resultRef} tabIndex={-1} role="group" aria-label="Результат публикации">
            {result}
          </VStack>
        )}
        {!shown && !isActionable && !isUnchecked && (
          <Text type="supporting" color="secondary" role="status">
            Проверяю, можно ли ещё опубликовать этот предпросмотр…
          </Text>
        )}
        {!shown && isActionable && (
          <VStack gap={2}>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <ClickSpark
                isInline
                // One burst per confirmation: a second click while it is in flight sparks nothing.
                disabled={isReduced || isBusy}
                sparkColor={[colors.done, colors.rail]}
                sparkCount={10}
                sparkRadius={24}
                duration={450}>
                <Button
                  label="Подтвердить публикацию"
                  style={touchTarget}
                  variant="primary"
                  isLoading={confirm.isPending}
                  isDisabled={cancel.isPending}
                  onClick={() => run('confirm')}
                />
              </ClickSpark>
              <Button label="Отменить" style={touchTarget} isLoading={cancel.isPending} isDisabled={confirm.isPending} onClick={() => run('cancel')} />
            </HStack>
            <Text type="supporting" color="secondary">
              {isBusy
                ? 'Сервер проверяет версию и записывает публикацию…'
                : 'Пока вы не подтвердите, ничего не публикуется.'}
            </Text>
          </VStack>
        )}
      </VStack>
    </Card>
  )
}
