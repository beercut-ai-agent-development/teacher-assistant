// The publication part of a draft sheet: the four steps, «Подготовить публикацию», and the last
// preview prepared in this session with its state as the server keeps it (waiting, outdated,
// published, cancelled). The preview itself opens on its own screen (or wherever `onOpenPreview` says).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { View } from 'react-native'

import { ApiError } from '@/api/errors'
import { draftKeys, usePreparePreview, usePreview } from '@/api/queries'
import type { Draft, Preview } from '@/api/types'
import { isPublishable } from '@/lib/labels'
import { useTheme } from '@/theme'
import { AppText, Button, Notice, Row } from '@/ui'
import { initialOutcome, stageOf } from '../PreviewCard'
import { PublicationSteps } from '../PublicationSteps'

const NOT_PUBLISHED: Partial<Record<Draft['kind'], string>> = {
  feedback: 'Отзывы на работы не публикуются: отзыв остаётся у преподавателя.',
  lesson_plan: 'Планы занятий не публикуются: план остаётся у преподавателя.',
}

export function openPreviewScreen(preview: Preview) {
  router.push({ pathname: '/drafts/preview/[id]', params: { id: preview.id } })
}

export interface DraftPublicationProps {
  draft: Draft
  /** From `GET /api/me`; null while the profile is loading. */
  canPublish: boolean | null
  courseTitle: string
  onOpenPreview?: (preview: Preview) => void
}

function LastPreview({ preview, currentVersion, onOpen }: { preview: Preview; currentVersion: number; onOpen: () => void }) {
  const theme = useTheme()
  const outcome = initialOutcome(preview, currentVersion)
  const state =
    outcome?.kind === 'stale'
      ? { text: 'Версия устарела', tone: 'redPen' as const }
      : outcome?.kind === 'confirmed-earlier'
        ? { text: 'Опубликовано', tone: 'stamp' as const }
        : outcome?.kind === 'cancelled'
          ? { text: 'Отменено', tone: 'graphite' as const }
          : null
  return (
    <View style={{ borderTopWidth: 1, borderBottomWidth: 0, borderColor: theme.colors.hairline, marginHorizontal: -theme.space.lg }}>
      <Row
        testID="last-preview"
        title={`Предпросмотр версии ${preview.version}`}
        subtitle={state ? undefined : 'ждёт подтверждения'}
        accessibilityLabel={`Предпросмотр версии ${preview.version}, ${state?.text ?? 'ждёт подтверждения'}`}
        accessibilityHint="Открывает предпросмотр"
        onPress={onOpen}
        leading={
          state ? (
            <AppText variant="caption" tone={state.tone} style={{ fontFamily: theme.fonts.uiMedium }}>
              {state.text}
            </AppText>
          ) : (
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.colors.highlighter }} />
          )
        }
      />
    </View>
  )
}

export function DraftPublication({ draft, canPublish, courseTitle, onOpenPreview = openPreviewScreen }: DraftPublicationProps) {
  const theme = useTheme()
  const queryClient = useQueryClient()
  const prepare = usePreparePreview(draft.id)
  const lastId = useQuery({
    queryKey: draftKeys.lastPreview(draft.id),
    queryFn: () => queryClient.getQueryData<string>(draftKeys.lastPreview(draft.id)) ?? null,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data
  const last = usePreview(lastId ?? '', { enabled: Boolean(lastId) })
  const preview = last.data && last.data.draft_id === draft.id ? last.data : null
  const current = draft.current.version
  const outcome = preview ? initialOutcome(preview, current) : null
  const isLiveForCurrent = Boolean(preview && !outcome && preview.version === current)
  // The current version went out from this session: the next step is the journal, not a new preview.
  const isPublishedCurrent = Boolean(preview && outcome?.kind === 'confirmed-earlier' && preview.version === current)

  let content
  if (!isPublishable(draft.kind)) {
    content = <AppText tone="graphite">{NOT_PUBLISHED[draft.kind] ?? 'Этот черновик не публикуется.'}</AppText>
  } else if (canPublish === false) {
    content = <AppText tone="graphite">{`У вашей роли нет права публиковать в курсе «${courseTitle}».`}</AppText>
  } else {
    const error = prepare.error
    const stage = prepare.isPending ? 'preview' : isLiveForCurrent ? 'confirmation' : preview && outcome ? stageOf(outcome, false) : 'draft'
    content = (
      <View style={{ gap: theme.space.md }}>
        <PublicationSteps stage={stage} testID="draft-publication-steps" />
        {preview ? <LastPreview preview={preview} currentVersion={current} onOpen={() => onOpenPreview(preview)} /> : null}
        {isPublishedCurrent ? (
          <Button label="Открыть журнал публикаций" variant="secondary" isFullWidth onPress={() => router.navigate('/more/publications')} />
        ) : isLiveForCurrent && preview ? (
          <Button label="Открыть предпросмотр" isFullWidth onPress={() => onOpenPreview(preview)} />
        ) : (
          <>
            <AppText tone="graphite">
              Сервер проверит группу и срок и покажет, что увидят студенты. До подтверждения ничего не публикуется.
            </AppText>
            {error ? (
              <Notice tone="error" title="Предпросмотр не подготовлен" description={error.message}>
                {error instanceof ApiError && error.code === 'already_published' ? (
                  <Button label="Открыть журнал публикаций" variant="ghost" onPress={() => router.navigate('/more/publications')} />
                ) : null}
              </Notice>
            ) : null}
            <Button
              label="Подготовить публикацию"
              isFullWidth
              isLoading={prepare.isPending}
              onPress={() => prepare.mutate(undefined, { onSuccess: next => onOpenPreview(next) })}
            />
          </>
        )}
      </View>
    )
  }

  return (
    <View style={{ gap: theme.space.sm }}>
      <AppText variant="heading" accessibilityRole="header">
        Публикация
      </AppText>
      {content}
    </View>
  )
}
