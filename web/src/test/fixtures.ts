// Response bodies in the shapes the backend returns (taken from the offline stand), for tests.
import type {
  AgentReply,
  AuditRecord,
  DocumentContent,
  DocumentInfo,
  Draft,
  DraftVersion,
  Preview,
  Publication,
  ReviewReply,
  Section,
  StoredFile,
  SubmissionInfo,
} from '../api/types'

const NOW = '2026-12-02T08:00:00+09:00'

export const assignmentBody =
  'Условие\nНапишите два запроса к базе `shop`:\n\n1. INNER JOIN: список заказов с именем клиента.\n2. LEFT JOIN: список всех клиентов с их заказами.\n\nФормат сдачи\nОдин SQL-файл `practice4.sql` с двумя запросами.'

export function draftVersion(overrides: Partial<DraftVersion> = {}): DraftVersion {
  return {
    draft_id: 'drf_assign',
    version: 2,
    group_id: 'ИС-21',
    title: 'Практика 4. Соединения таблиц (JOIN)',
    body: assignmentBody,
    deadline: '2026-12-06T18:00:00+09:00',
    sources: [{ anchor: 'db/praktika-4#zadanie', title: 'Практика 4. Соединения таблиц (JOIN) — Задание' }],
    content_hash: 'hash-v2',
    created_at: NOW,
    ...overrides,
  }
}

export function draft(overrides: Partial<Draft> = {}, current: Partial<DraftVersion> = {}): Draft {
  const base = draftVersion(current)
  return {
    id: base.draft_id,
    teacher_id: 'teacher-demo',
    course_id: 'db',
    kind: 'assignment',
    current: base,
    created_at: '2026-12-02T07:50:00+09:00',
    updated_at: NOW,
    ...overrides,
  }
}

export const feedbackDraft = draft(
  { id: 'drf_review', kind: 'feedback' },
  {
    draft_id: 'drf_review',
    version: 1,
    title: 'Отзыв: practice4-partial.sql',
    body: 'Работа: practice4-partial.sql\nПредложенные баллы: 3 из 10.',
    deadline: null,
  },
)

export function preview(overrides: Partial<Preview> = {}): Preview {
  return {
    id: 'prv_1',
    draft_id: 'drf_assign',
    version: 2,
    content_hash: 'hash-v2',
    teacher_id: 'teacher-demo',
    status: 'pending',
    kind: 'assignment',
    course_id: 'db',
    course_title: 'Базы данных',
    group_id: 'ИС-21',
    title: 'Практика 4. Соединения таблиц (JOIN)',
    body: assignmentBody,
    deadline: '2026-12-06T18:00:00+09:00',
    created_at: NOW,
    ...overrides,
  }
}

export function publication(overrides: Partial<Publication> = {}): Publication {
  return {
    id: 'pub_08d620d8ec09',
    preview_id: 'prv_1',
    draft_id: 'drf_assign',
    version: 2,
    kind: 'assignment',
    course_id: 'db',
    group_id: 'ИС-21',
    title: 'Практика 4. Соединения таблиц (JOIN)',
    body: assignmentBody,
    deadline: '2026-12-06T18:00:00+09:00',
    teacher_id: 'teacher-demo',
    published_at: NOW,
    ...overrides,
  }
}

export const documents: DocumentInfo[] = [
  { course_id: 'da', slug: 'praktikum', title: 'Практикум по курсу «Анализ данных»', kind: 'practice', updated_at: NOW },
  { course_id: 'db', slug: 'metodichka', title: 'Методические указания по курсу «Базы данных»', kind: 'guide', updated_at: NOW },
  { course_id: 'db', slug: 'praktika-4', title: 'Практика 4. Соединения таблиц (JOIN)', kind: 'practice', updated_at: NOW },
]

export const guideMarkdown =
  '# Методические указания по курсу «Базы данных»\n\n## Общие правила сдачи работ\n\nПрактические работы сдаются через учебный курс.\n\n## Практика по агрегации\n\n```sql\nSELECT customer_id, COUNT(*) FROM orders GROUP BY customer_id;\n```\n'

export function documentContent(markdown = guideMarkdown): DocumentContent {
  return { course_id: 'db', slug: 'metodichka', title: 'Методические указания по курсу «Базы данных»', kind: 'guide', markdown }
}

export const submissions: SubmissionInfo[] = [
  { id: 'sub_90db46913103', name: 'practice4-partial.sql', size: 117, created_at: NOW },
]

export const files: StoredFile[] = [
  { id: 'file_d80d0aee9110', name: 'SQL JOIN, ИС-21.pptx', kind: 'pptx', size: 22806, course_id: 'db', created_at: NOW },
]

export const auditRecords: AuditRecord[] = [
  {
    id: 12,
    ts: NOW,
    request_id: 'req_2bfbd9fbd87f',
    trace_id: 'trc_cad9c1867454',
    teacher_id: 'teacher-demo',
    tool: 'review_submission',
    status: 'ok',
    detail_code: null,
  },
  {
    id: 11,
    ts: NOW,
    request_id: 'req_4837b203bc87',
    trace_id: 'trc_e4bc0132f7b6',
    teacher_id: 'teacher-demo',
    tool: 'prepare_publication',
    status: 'rejected',
    detail_code: 'publish_intent_required',
  },
]

export function apiError(code: string, message: string, details: Record<string, unknown> = {}) {
  return { error: { code, message, details } }
}

export const offlineNote =
  'Модель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.'

/** A reply of `POST /api/chat` as the offline stand returns it (S2 after the course is named). */
export function agentReply(overrides: Partial<AgentReply> = {}): AgentReply {
  return {
    conversation_id: 'cnv_1',
    request_id: 'req_1',
    trace_id: 'trc_1',
    status: 'ok',
    text: `Практическое занятие по теме «SQL JOIN» курса «Базы данных». Рассчитано на одну пару. [1]\n\nИсточники:\n[1] Практика 4. Соединения таблиц (JOIN)\n\n${offlineNote}`,
    trace: [
      {
        tool: 'search_course',
        status: 'ok',
        detail_code: null,
        sources: [
          { anchor: 'db/praktika-4#intro', title: 'Практика 4. Соединения таблиц (JOIN)' },
          { anchor: 'db/praktika-4#celi', title: 'Практика 4. Соединения таблиц (JOIN) — Цели' },
        ],
      },
    ],
    sources: [{ anchor: 'db/praktika-4#intro', title: 'Практика 4. Соединения таблиц (JOIN)' }],
    draft_id: null,
    drafts: [],
    preview: null,
    publication: null,
    offline: true,
    files: [],
    review: null,
    ...overrides,
  }
}

export function section(overrides: Partial<Section> = {}): Section {
  return {
    anchor: 'db/praktika-4#intro',
    course_id: 'db',
    document_slug: 'praktika-4',
    document_title: 'Практика 4. Соединения таблиц (JOIN)',
    section_title: 'Практика 4. Соединения таблиц (JOIN)',
    text: 'Практическое занятие по теме «SQL JOIN». Рассчитано на одну пару.',
    ...overrides,
  }
}

/** The review of practice4-partial.sql (S10), with one criterion left to the teacher. */
export function review(overrides: Partial<ReviewReply> = {}): ReviewReply {
  return {
    draft_id: 'drf_review',
    submission_id: 'sub_90db46913103',
    points: 3,
    maximum: 10,
    criteria: [
      { criterion: 'INNER JOIN', points: 3, maximum: 3, found: true, fragment: 'INNER JOIN customers AS c ON c.id = o.customer_id', advice: null },
      { criterion: 'LEFT JOIN', points: 0, maximum: 3, found: false, fragment: null, advice: 'Начните запрос с customers и присоедините orders через LEFT JOIN.' },
      { criterion: 'Сравнение результатов', points: null, maximum: 4, found: null, fragment: null, advice: null },
    ],
    ...overrides,
  }
}
