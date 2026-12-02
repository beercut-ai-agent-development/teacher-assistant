// Russian names for the codes the API returns. One map per kind of code, shared by every screen
// (the action log, the line of the turn in the conversation, the draft and material lists).
import type { DraftKind } from '@/api/types'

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

/** Grammatical form of each tool's Russian name: a status word under it agrees with it. */
type Form = 'm' | 'f' | 'n' | 'pl'

const TOOL_FORMS: Record<string, Form> = {
  get_schedule: 'n', // Расписание
  search_course: 'pl', // Материалы
  save_draft: 'm', // Черновик
  update_draft: 'f', // Правка
  prepare_publication: 'm', // Предпросмотр
  confirm_publication: 'f', // Публикация
  cancel_publication: 'f', // Отмена
  export_presentation: 'pl', // Слайды
  review_submission: 'f', // Проверка работы
}

/** What a finished step did, said of the tool's name («Черновик — сохранён»). */
const DONE_WORDS: Record<string, string> = {
  get_schedule: 'получено',
  search_course: 'найдены',
  save_draft: 'сохранён',
  update_draft: 'внесена',
  prepare_publication: 'подготовлен',
  confirm_publication: 'выполнена',
  cancel_publication: 'выполнена',
  export_presentation: 'готовы',
  review_submission: 'выполнена',
}

const REFUSED: Record<Form, string> = { m: 'отклонён', f: 'отклонена', n: 'отклонено', pl: 'отклонены' }
const DONE: Record<Form, string> = { m: 'выполнен', f: 'выполнена', n: 'выполнено', pl: 'выполнены' }

/**
 * The status of a step of the turn in words that agree with the tool's name: «Публикация —
 * отклонена», «Материалы — найдены». Words that are not said of the tool («пусто», «нужно
 * уточнение», «нет доступа») read the same for every tool. A detail code can name the reason:
 * `needs_model` is «нужна модель». The same words as the web client.
 */
export function toolStatusLabel(tool: string, status: string, detailCode?: string | null): string {
  const form = TOOL_FORMS[tool] ?? 'n'
  if (status === 'refused' && detailCode === 'needs_model') return 'нужна модель'
  switch (status) {
    case 'ok':
      return DONE_WORDS[tool] ?? DONE[form]
    case 'empty':
      return 'пусто'
    case 'needs_clarification':
      return 'нужно уточнение'
    case 'unavailable':
      return 'источник недоступен'
    case 'denied':
      return 'нет доступа'
    case 'invalid':
    case 'refused':
      return REFUSED[form]
    case 'error':
      return 'ошибка'
    default:
      return status
  }
}

export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  assignment: 'Задание',
  announcement: 'Объявление',
  lesson_plan: 'План занятия',
  feedback: 'Отзыв на работу',
}

/** A kind as a reply lists it (a plain string in the schema): an unknown one reads «Черновик». */
export function draftKindLabel(kind: string): string {
  return Object.hasOwn(DRAFT_KIND_LABELS, kind) ? DRAFT_KIND_LABELS[kind as DraftKind] : 'Черновик'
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
