// The preview card of a reply. Its state comes from the server, read when the card mounts and
// after every turn (`GET /api/previews/{id}`): a typed «Подтверждаю», a later edit of the draft or a
// newer preview settle it, and a settled card never offers a button again. A pending preview whose
// draft has changed since is outdated: the server would refuse it, so the card says so first.
import { Button } from '@astryxdesign/core/Button'
import { VStack } from '@astryxdesign/core/Stack'
import { Banner } from '@astryxdesign/core/Banner'
import { useQueryClient } from '@tanstack/react-query'
import { auditKeys, sessionKeys, useDraft, usePreview, usePublications } from '../../api/queries'
import type { Preview } from '../../api/types'
import { PreviewCard, type PreviewOutcome } from '../../components/PreviewCard'

export interface ChatPreviewCardProps {
  /** The preview as the reply returned it: what is shown while the server is asked. */
  preview: Preview
  onShowCurrentVersion: (draftId: string) => void
}

export function ChatPreviewCard({ preview, onShowCurrentVersion }: ChatPreviewCardProps) {
  const queryClient = useQueryClient()
  const live = usePreview(preview.id)
  const draft = useDraft(preview.draft_id, !live.data || live.data.status === 'pending')
  const isConfirmed = live.data?.status === 'confirmed'
  const publications = usePublications({ enabled: isConfirmed })

  let settled: PreviewOutcome | null = null
  let isKnown = false
  const now = live.data
  if (now) {
    if (now.status === 'confirmed') {
      // The record is read from the journal first, so the card says «Опубликовано» with it.
      if (!publications.isPending) {
        const record = publications.data?.publications.find(p => p.preview_id === now.id)
        settled = record ? { kind: 'published', publication: record, created: true } : { kind: 'confirmed-earlier' }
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
      if (current.version !== now.version || current.content_hash !== now.content_hash)
        settled = { kind: 'stale', draftId: now.draft_id, currentVersion: current.version }
      isKnown = true
    }
  }

  // A failed read hides nothing: the text to confirm stays (it was taken out of the reply's text),
  // only the buttons wait for a state the server has confirmed. A card that was already actionable
  // keeps its state when a later background read fails.
  const isUnchecked = !isKnown && (live.isError || ((!now || now.status === 'pending') && draft.isError))
  const card = (
    <PreviewCard
      // The card's own first state is always «waiting»: what the server says comes in `settled`.
      preview={{ ...(now ?? preview), status: 'pending' }}
      settled={settled}
      isActionable={isKnown}
      isUnchecked={isUnchecked}
      isCompact
      headingLevel={4}
      onShowCurrentVersion={onShowCurrentVersion}
      onOutcome={() => {
        void queryClient.invalidateQueries({ queryKey: auditKeys.all })
        void queryClient.invalidateQueries({ queryKey: sessionKeys.modelUsage })
      }}
    />
  )
  if (!isUnchecked) return card
  return (
    <VStack gap={2}>
      <Banner
        status="warning"
        title="Не удалось проверить предпросмотр"
        description="Текст ниже ещё не опубликован. Кнопки появятся, когда сервер подтвердит состояние."
        endContent={
          <Button label="Повторить" size="sm" onClick={() => {
            if (live.isError) void live.refetch()
            if (draft.isError) void draft.refetch()
          }} />
        }
      />
      {card}
    </VStack>
  )
}
