// The presentation templates the server knows, by their Russian names.
import type { ChatRequest } from '../../api/types'

export type PresentationTemplate = ChatRequest['presentation_template']

export const TEMPLATE_LABELS: Record<PresentationTemplate, string> = {
  sage: 'Светлый',
  midnight: 'Тёмный',
}
