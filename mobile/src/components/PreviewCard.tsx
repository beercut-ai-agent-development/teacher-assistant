// A prepared publication: what the students will see (course, group, deadline, version, the text
// as a sheet) with «Подтвердить публикацию» and «Отменить», and the result the server returned.
// Used on the preview screen and, in the conversation, as the card of a reply.
//
// The result is shown only from the server's answer: «Опубликовано» needs the record the confirm
// call returned; `created: false` says the version was already published; `409 stale_confirmation`
// says the version is outdated and offers the current one; `403 publish_forbidden` says the role
// may not publish. A second tap while the confirmation is in flight sends nothing.
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ApiError, errorMessage } from '@/api/errors'
import { useCancelPreview, useConfirmPreview, usePreparePreview } from '@/api/queries'
import type { Preview, Publication } from '@/api/types'
import { formatDayTime } from '@/lib/format'
import { DRAFT_KIND_LABELS } from '@/lib/labels'
import { useTheme } from '@/theme'
import { announce, AppText, Button, Facts, Notice, PaperSheet, useAnnouncement, useRetry } from '@/ui'
import { PlainText } from './PlainText'
import { PublicationSteps, type PublicationStage } from './PublicationSteps'
import { Stamp } from './Stamp'

/** What the server answered for this preview. */
export type PreviewOutcome =
  | { kind: 'published'; publication: Publication; created: boolean }
  /** The preview was confirmed earlier (a reloaded screen); the record is not at hand. */
  | { kind: 'confirmed-earlier' }
  | { kind: 'stale'; draftId: string; currentVersion: number | null }
  | { kind: 'forbidden'; message: string }
  | { kind: 'cancelled' }

export interface PreviewCardProps {
  preview: Preview
  /**
   * The draft's current version as the server reports it (`GET /api/drafts/{id}`), when known. A
   * pending preview of an older version is shown as outdated and offers no confirmation.
   */
  currentVersion?: number | null
  /** After an outdated answer, «Показать актуальную версию» calls this; without it the draft opens at `/drafts/{id}`. */
  onShowCurrentVersion?: (draftId: string) => void
  /** Called once with the server's answer, e.g. to refresh what surrounds the card. */
  onOutcome?: (outcome: PreviewOutcome) => void
  /** The four steps above the card; on by default. */
  hasSteps?: boolean
  /**
   * What the server already says about the preview (read from `GET /api/previews/{id}` by the
   * caller); it wins over the preview's own status. The teacher's own action wins over both.
   */
  settled?: PreviewOutcome | null
  /**
   * Whether the draft's current version is known yet. While it is checked, and when the check
   * failed, no confirmation is offered: an outdated preview must not look confirmable.
   */
  versionCheck?: VersionCheck
  /**
   * «Подготовить заново» on a cancelled or outdated preview prepares a new one of the draft's
   * current version and hands it here (the screen replaces its route, a chat card shows it).
   */
  onPrepared?: (preview: Preview) => void
  testID?: string
}

export type VersionCheck =
  | { status: 'known' }
  | { status: 'checking' }
  | { status: 'failed'; error: unknown; onRetry: () => void; isRetrying?: boolean }
  /** The preview's state could not be read; the caller says so above the card. No button. */
  | { status: 'unchecked' }

function announcement(outcome: PreviewOutcome): string {
  switch (outcome.kind) {
    case 'published':
      return outcome.created
        ? `Опубликовано. Запись в журнале: ${outcome.publication.id}.`
        : `Эта версия уже опубликована. Запись в журнале: ${outcome.publication.id}.`
    case 'confirmed-earlier':
      return 'Эта версия уже опубликована.'
    case 'stale':
      return 'Версия устарела: текст меняли или публикацию отменили. Ничего не опубликовано.'
    case 'forbidden':
      return `Нет права публиковать. ${outcome.message} Ничего не опубликовано.`
    case 'cancelled':
      return 'Публикация отменена. Ничего не опубликовано.'
  }
}

/** The outcome the server's own state of the preview already tells, before any action. */
export function initialOutcome(preview: Preview, currentVersion?: number | null): PreviewOutcome | null {
  switch (preview.status) {
    case 'confirmed':
      return { kind: 'confirmed-earlier' }
    case 'cancelled':
      return { kind: 'cancelled' }
    case 'stale':
      return { kind: 'stale', draftId: preview.draft_id, currentVersion: currentVersion ?? null }
    default:
      if (typeof currentVersion === 'number' && currentVersion > preview.version) {
        return { kind: 'stale', draftId: preview.draft_id, currentVersion }
      }
      return null
  }
}

export function stageOf(outcome: PreviewOutcome | null, failed: boolean): PublicationStage {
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

const openJournal = () => router.navigate('/more/publications')

function PublishedResult({ outcome, isFresh }: { outcome: Extract<PreviewOutcome, { kind: 'published' | 'confirmed-earlier' }>; isFresh: boolean }) {
  const theme = useTheme()
  const journal = <Button label="Открыть журнал публикаций" variant="ghost" onPress={openJournal} />
  if (outcome.kind === 'confirmed-earlier') {
    return (
      <View style={{ gap: theme.space.md }}>
        <Stamp testID="stamp" />
        <Notice tone="success" title="Эта версия уже опубликована" description="Запись смотрите в журнале публикаций.">
          {journal}
        </Notice>
      </View>
    )
  }
  const { publication, created } = outcome
  return (
    <View style={{ gap: theme.space.md }}>
      <Stamp testID="stamp" isFresh={isFresh && created} detail={formatDayTime(publication.published_at)} />
      <Notice
        tone="success"
        title={created ? 'Опубликовано' : 'Эта версия уже опубликована'}
        description={
          created
            ? `Запись в журнале: ${publication.id}`
            : `Запись в журнале: ${publication.id}. Опубликовано ${formatDayTime(publication.published_at)}. Повтор не создал новую запись.`
        }>
        {journal}
      </Notice>
    </View>
  )
}

function PrepareAgain({ draftId, onPrepared }: { draftId: string; onPrepared: (preview: Preview) => void }) {
  const prepare = usePreparePreview(draftId)
  const failure = prepare.error ? `Предпросмотр не подготовлен. ${prepare.error.message}` : null
  useAnnouncement(failure)
  return (
    <>
      <Button
        label="Подготовить заново"
        variant="secondary"
        isLoading={prepare.isPending}
        accessibilityHint="Готовит новый предпросмотр актуальной версии черновика"
        onPress={() => {
          if (!prepare.isPending) prepare.mutate(undefined, { onSuccess: onPrepared })
        }}
      />
      {failure ? (
        <AppText tone="redPen" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ width: '100%' }}>
          {failure}
        </AppText>
      ) : null}
    </>
  )
}

export function PreviewCard({
  preview,
  currentVersion,
  onShowCurrentVersion,
  onOutcome,
  hasSteps = true,
  settled: told = null,
  versionCheck = { status: 'known' },
  onPrepared,
  testID,
}: PreviewCardProps) {
  const theme = useTheme()
  const confirm = useConfirmPreview()
  const cancel = useCancelPreview()
  const [settled, setSettled] = useState<PreviewOutcome | null>(null)
  const [isFresh, setIsFresh] = useState(false)
  const [failure, setFailure] = useState<{ title: string; description: string } | null>(null)
  // A ref, not state: two taps in one frame must not both get through.
  const inFlight = useRef(false)
  // The teacher's own action wins; before it, what the server's state of the preview tells.
  const outcome = settled ?? told ?? initialOutcome(preview, currentVersion)
  const versionAsked = useRetry(versionCheck.status === 'failed' ? versionCheck.error : null)

  const settle = (next: PreviewOutcome) => {
    setSettled(next)
    setFailure(null)
    announce(announcement(next))
    onOutcome?.(next)
  }

  const fail = (title: string, description: string) => {
    setFailure({ title, description })
    announce(`${title}. ${description}`)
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
      fail(action === 'confirm' ? 'Публикация не подтверждена' : 'Публикация не отменена', message)
    }
  }

  const run = (action: 'confirm' | 'cancel') => {
    if (inFlight.current || outcome || versionCheck.status !== 'known') return
    inFlight.current = true
    setFailure(null)
    const done = () => {
      inFlight.current = false
    }
    if (action === 'confirm') {
      confirm.mutate(preview.id, {
        onSuccess: result => {
          if (result.created) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
          setIsFresh(true)
          settle({ kind: 'published', publication: result.publication, created: result.created })
        },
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

  const showCurrent = (draftId: string) => {
    if (onShowCurrentVersion) onShowCurrentVersion(draftId)
    else router.navigate({ pathname: '/drafts/[id]', params: { id: draftId } })
  }

  // The outcome is told when the teacher's action ends (`settle`, `fail`), not when its notice appears:
  // a card opened on an outcome the server already knew is not read out.
  let result = null
  if (outcome?.kind === 'published' || outcome?.kind === 'confirmed-earlier') {
    result = <PublishedResult outcome={outcome} isFresh={isFresh} />
  } else if (outcome?.kind === 'stale') {
    result = (
      <Notice
        tone="error"
        isAnnounced={false}
        title="Версия устарела: текст меняли или публикацию отменили"
        description={
          outcome.currentVersion !== null
            ? `Актуальная версия — ${outcome.currentVersion}. Ничего не опубликовано.`
            : 'Ничего не опубликовано.'
        }>
        <Button label="Показать актуальную версию" variant="secondary" onPress={() => showCurrent(outcome.draftId)} />
        {onPrepared ? <PrepareAgain draftId={outcome.draftId} onPrepared={onPrepared} /> : null}
      </Notice>
    )
  } else if (outcome?.kind === 'forbidden') {
    result = <Notice tone="error" isAnnounced={false} title="Нет права публиковать" description={`${outcome.message} Ничего не опубликовано.`} />
  } else if (outcome?.kind === 'cancelled') {
    result = (
      <Notice
        tone="info"
        title="Публикация отменена"
        description="Ничего не опубликовано. Чтобы опубликовать, подготовьте предпросмотр заново.">
        {onPrepared ? <PrepareAgain draftId={preview.draft_id} onPrepared={onPrepared} /> : null}
      </Notice>
    )
  } else if (failure) {
    result = <Notice tone="error" isAnnounced={false} title={failure.title} description={failure.description} />
  }

  const isBusy = confirm.isPending || cancel.isPending
  const isOutdated = outcome?.kind === 'stale'

  return (
    <View testID={testID} accessibilityLabel="Предпросмотр публикации" style={{ gap: theme.space.lg }}>
      {hasSteps ? <PublicationSteps testID="publication-steps" stage={stageOf(outcome, Boolean(failure))} /> : null}
      <Facts
        items={[
          { label: 'Курс', value: preview.course_title },
          { label: 'Группа', value: preview.group_id },
          { label: 'Срок сдачи', value: preview.deadline ? formatDayTime(preview.deadline) : 'Не задан' },
          { label: 'Что публикуется', value: `${DRAFT_KIND_LABELS[preview.kind]}, версия ${preview.version}` },
        ]}
      />
      {!outcome ? (
        <AppText variant="caption" style={[styles.pending, { backgroundColor: theme.colors.highlighter, color: theme.colors.onHighlighter }]}>
          Ждёт подтверждения
        </AppText>
      ) : null}
      <PaperSheet style={isOutdated ? { borderColor: theme.colors.redPen, borderStyle: 'dashed' } : undefined} testID="preview-sheet">
        <View style={{ gap: theme.space.md }}>
          <AppText variant="heading" accessibilityRole="header">
            {preview.title}
          </AppText>
          <PlainText text={preview.body} />
        </View>
      </PaperSheet>
      {result ? (
        <View accessibilityLabel="Результат публикации" testID="preview-result">
          {result}
        </View>
      ) : null}
      {!outcome && versionCheck.status === 'checking' ? (
        <AppText variant="caption" tone="graphite" accessibilityLiveRegion="polite" testID="version-checking">
          Проверяю версию…
        </AppText>
      ) : null}
      {!outcome && versionCheck.status === 'failed' ? (
        <Notice
          tone="error"
          isAnnounced={!versionAsked.isAsked}
          title="Не удалось проверить версию черновика"
          description={errorMessage(versionCheck.error)}>
          <Button label="Повторить" variant="secondary" isLoading={versionCheck.isRetrying} onPress={() => versionAsked.retry(versionCheck.onRetry)} />
        </Notice>
      ) : null}
      {!outcome && versionCheck.status === 'known' ? (
        <View style={{ gap: theme.space.sm }}>
          <Button
            label="Подтвердить публикацию"
            isFullWidth
            isLoading={confirm.isPending}
            disabled={cancel.isPending}
            onPress={() => run('confirm')}
          />
          <Button label="Отменить" variant="secondary" isFullWidth isLoading={cancel.isPending} disabled={confirm.isPending} onPress={() => run('cancel')} />
          <AppText variant="caption" tone="graphite" accessibilityLiveRegion="polite">
            {isBusy ? 'Сервер проверяет версию и записывает публикацию…' : 'Пока вы не подтвердите, ничего не публикуется.'}
          </AppText>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  pending: { alignSelf: 'flex-start', paddingHorizontal: 6, paddingVertical: 2 },
})
