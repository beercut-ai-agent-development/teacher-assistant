// Russian names for the codes the API returns. One map per kind of code, shared by every screen
// (the action log, the line of the turn in the conversation, the draft and material lists).
import type { DraftKind } from '../api/types'

/** Tool names of the agent's registry, as the line of the turn and the action log show them. */
export const TOOL_LABELS: Record<string, string> = {
  get_schedule: 'Расписание',
  search_course: 'Материалы',
  save_draft: 'Черновик',
  update_draft: 'Правка',
  prepare_publication: 'Предпросмотр',
  confirm_publication: 'Публикация',
  cancel_publication: 'Отмена',
  export_presentation: 'Слайды',
  review_submission: 'Проверка работы',
}

/** The Russian name of a tool; a tool the map does not know is shown by its code. */
export function toolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? tool
}

export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  assignment: 'Задание',
  announcement: 'Объявление',
  lesson_plan: 'План занятия',
  feedback: 'Отзыв на работу',
}

/** Kinds the server publishes; the others stay with the teacher. */
export const PUBLISHABLE_KINDS: readonly DraftKind[] = ['assignment', 'announcement']

export function isPublishable(kind: DraftKind): boolean {
  return PUBLISHABLE_KINDS.includes(kind)
}

/** Kinds of course documents in the demo set; an unknown kind is shown by its code. */
export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  lecture: 'Лекция',
  practice: 'Практика',
  guide: 'Методические указания',
  note: 'Заметка',
}

export function documentKindLabel(kind: string): string {
  return DOCUMENT_KIND_LABELS[kind] ?? kind
}

/** Statuses of a tool call in the action log (`AuditStatus` of the backend). */
export const AUDIT_STATUS_LABELS: Record<string, string> = {
  ok: 'выполнено',
  error: 'ошибка',
  denied: 'нет доступа',
  rejected: 'отклонено',
  unavailable: 'источник недоступен',
}

export function auditStatusLabel(status: string): string {
  return AUDIT_STATUS_LABELS[status] ?? status
}
