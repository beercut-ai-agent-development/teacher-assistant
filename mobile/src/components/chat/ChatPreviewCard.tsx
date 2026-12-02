// The preview card of a reply. Its state comes from the server, read when the card appears and
// after every turn (`GET /api/previews/{id}`): a typed «Подтверждаю», a later edit of the draft or a
// newer preview settle it, and a settled card never offers a button again. While the state is not
// known there is no button. A pending preview whose draft changed since is outdated: the server
// would refuse it, so the card says so first. «Подготовить заново» shows the new preview in place,
// kept with the turn so it is still there when the conversation is opened again.
import { useQueryClient } from '@tanstack/react-query'
import { View } from 'react-native'

import { errorMessage } from '@/api/client'
import { auditKeys, sessionKeys, useDraft, usePreparedPreview, usePreview, usePublications } from '@/api/queries'
import type { Preview } from '@/api/types'
import { useTheme } from '@/theme'
import { Button, Notice, useRetry } from '@/ui'
import { PreviewCard, type PreviewOutcome, type VersionCheck } from '../PreviewCard'

export function ChatPreviewCard({ preview: replied, conversationId, turnKey }: { preview: Preview; conversationId: string; turnKey: string }) {
  const theme = useTheme()
  const queryClient = useQueryClient()
  // «Подготовить заново» replaces the preview the reply returned with the new one.
  const { prepared, keep } = usePreparedPreview(conversationId, turnKey)
  const preview = prepared ?? replied
  const live = usePreview(preview.id)
  const now = live.data
  const draft = useDraft(preview.draft_id, { enabled: !now || now.status === 'pending' })
  const isConfirmed = now?.status === 'confirmed'
  const publications = usePublications({ enabled: isConfirmed })

  let settled: PreviewOutcome | null = null
  let isKnown = false
  if (now) {
    if (now.status === 'confirmed') {
      // The record is read from the journal first, so the card says «Опубликовано» with it.
      if (publications.data) {
        const record = publications.data.publications.find(p => p.preview_id === now.id)
        settled = record ? { kind: 'published', publication: record, created: true } : { kind: 'confirmed-earlier' }
        isKnown = true
      } else if (publications.error) {
        settled = { kind: 'confirmed-earlier' }
        isKnown = true
      }
    } else if (now.status === 'cancelled') {
      settled = { kind: 'cancelled' }
      isKnown = true
    } else if (now.status === 'stale') {
      settled = { kind: 'stale', draftId: now.draft_id, currentVersion: draft.data?.current.version ?? null }
      isKnown = true
    } else if (draft.data) {
      const current = draft.data.current
      if (current.version !== now.version || current.content_hash !== now.content_hash) {
        settled = { kind: 'stale', draftId: now.draft_id, currentVersion: current.version }
      }
      isKnown = true
    }
  }

  // A failed read hides nothing: the text to confirm stays, only the buttons wait for a state the
  // server has confirmed. A card already known keeps its state when a later background read fails.
  const isUnchecked = !isKnown && (live.isError || ((!now || now.status === 'pending') && draft.isError))
  const asked = useRetry(live.error ?? draft.error)
  const retry = () =>
    asked.retry(() => {
      if (live.isError) void live.refetch()
      if (draft.isError) void draft.refetch()
    })
  const versionCheck: VersionCheck = isKnown ? { status: 'known' } : isUnchecked ? { status: 'unchecked' } : { status: 'checking' }

  return (
    <View style={{ gap: theme.space.sm }}>
      {isUnchecked ? (
        <Notice
          tone="pending"
          isAnnounced={!asked.isAsked}
          title="Не удалось проверить предпросмотр"
          description={`Текст ниже ещё не опубликован. Кнопки появятся, когда сервер подтвердит состояние. ${errorMessage(live.error ?? draft.error)}`}>
          <Button label="Повторить" variant="secondary" isLoading={live.isFetching || draft.isFetching} onPress={retry} />
        </Notice>
      ) : null}
      <PreviewCard
        key={preview.id}
        // The card's own first state is always «waiting»: what the server says comes in `settled`.
        preview={{ ...(now ?? preview), status: 'pending' }}
        settled={settled}
        versionCheck={versionCheck}
        hasSteps={false}
        onPrepared={keep}
        onOutcome={() => {
          void queryClient.invalidateQueries({ queryKey: auditKeys.all })
          void queryClient.invalidateQueries({ queryKey: sessionKeys.modelUsage })
        }}
        testID="chat-preview-card"
      />
    </View>
  )
}
