// The contract between «Работы» and the conversation: «Проверить» opens the chat tab with the
// route parameter `submissionId`, `/?submissionId=sub_…`. The conversation reads it with
// `readAttachedWork(useLocalSearchParams())` and sends it as `submission_id` with the next message.
import { router } from 'expo-router'

export const ATTACHED_WORK_PARAM = 'submissionId'

export function openChatWithWork(submissionId: string) {
  router.navigate({ pathname: '/', params: { [ATTACHED_WORK_PARAM]: submissionId } })
}

/** The attached work's id from the route parameters, or null when there is none. */
export function readAttachedWork(params: Record<string, string | string[] | undefined>): string | null {
  const value = params[ATTACHED_WORK_PARAM]
  const id = Array.isArray(value) ? value[0] : value
  return typeof id === 'string' && id ? id : null
}
