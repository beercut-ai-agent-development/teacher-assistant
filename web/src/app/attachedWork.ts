// The contract between «Работы» and the conversation: «Проверить» opens the chat at `/` with the
// work attached through router state, `navigate('/', { state: { submissionId } })`. The
// conversation reads it with `readAttachedWork(location.state)` and sends the id as
// `submission_id` with the next message.
import type { NavigateFunction } from 'react-router'

export interface AttachedWorkState {
  submissionId: string
}

export function openChatWithWork(navigate: NavigateFunction, submissionId: string) {
  const state: AttachedWorkState = { submissionId }
  void navigate('/', { state })
}

/** The attached work's id from router state, or null when there is none. */
export function readAttachedWork(state: unknown): string | null {
  if (state && typeof state === 'object' && 'submissionId' in state) {
    const id = (state as { submissionId: unknown }).submissionId
    return typeof id === 'string' && id ? id : null
  }
  return null
}
