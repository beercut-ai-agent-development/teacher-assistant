// What the desk panel beside the conversation can show, and the title of its header.
import type { ReviewReply, SourceRef } from '../../api/types'

export type DeskItem =
  /** The sources of a citation or of a step of the turn, one of them shown. */
  | { kind: 'sources'; title: string; sources: readonly SourceRef[]; selected: string }
  | { kind: 'draft'; draftId: string }
  | { kind: 'review'; review: ReviewReply }

export function deskTitle(item: DeskItem): string {
  switch (item.kind) {
    case 'sources':
      return item.title
    case 'draft':
      return 'Черновик'
    case 'review':
      return 'Отзыв на работу'
  }
}
