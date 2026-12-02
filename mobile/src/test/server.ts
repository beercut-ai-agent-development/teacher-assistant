// `fetch` stubbed at the boundary with the shapes the real backend returns (captured from the
// offline stand at STAND_NOW=2026-12-02T08:00:00+09:00). Each test lists the answers it needs.
import type { Lesson } from '@/api/types'

export interface StubResponse {
  status?: number
  body?: unknown
  /** A file answer (a download): raw bytes and its headers instead of a JSON body. */
  file?: { bytes: Uint8Array; headers: Record<string, string> }
}

type Handler =
  | StubResponse
  | ((request: { url: string; method: string; body: unknown; headers: Record<string, string> }) => StubResponse | Promise<StubResponse>)

export interface RecordedRequest {
  method: string
  path: string
  headers: Record<string, string>
  body: unknown
}

/**
 * Replaces global fetch. Routes are `"GET /api/schedule"` (query string ignored when matching) and
 * answer with a status and a JSON body; an unknown route answers 404 like the server would.
 */
export function stubServer(routes: Record<string, Handler>) {
  const requests: RecordedRequest[] = []
  const fetchMock = jest.fn(async (input: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const path = url.replace(/^https?:\/\/[^/]+/, '')
    const raw = init.body as unknown
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw
    const headers = init.headers ?? {}
    requests.push({ method, path, headers, body })
    const key = `${method} ${path.split('?')[0]}`
    const handler = routes[key]
    const answer: StubResponse = handler
      ? typeof handler === 'function'
        ? await handler({ url, method, body, headers })
        : handler
      : { status: 404, body: { error: { code: 'not_found', message: 'Не найдено.', details: {} } } }
    const status = answer.status ?? 200
    const text = answer.body === undefined ? '' : JSON.stringify(answer.body)
    const fileHeaders = Object.fromEntries(Object.entries(answer.file?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get: (name: string) =>
          answer.file ? (fileHeaders[name.toLowerCase()] ?? null) : name.toLowerCase() === 'content-type' ? 'application/json' : null,
      },
      text: async () => text,
      json: async () => JSON.parse(text),
      arrayBuffer: async () => (answer.file ? answer.file.bytes.buffer : new ArrayBuffer(0)),
    }
  })
  globalThis.fetch = fetchMock as unknown as typeof fetch
  return { fetchMock, requests }
}

export const HEALTH = { status: 'ok', now: '2026-12-02T08:00:00+09:00' }

export const MODEL_OFFLINE = {
  configured: false,
  offline: true,
  used: null,
  remaining: null,
  tokens: null,
  remaining_tokens: null,
}

export const TEACHER = { id: 'teacher-demo', name: 'Демо-преподаватель' }

export const COURSES = [
  { id: 'da', title: 'Анализ данных', can_publish: true, groups: ['ПИ-22'] },
  { id: 'db', title: 'Базы данных', can_publish: true, groups: ['ИС-21'] },
]

export const ME = { teacher: TEACHER, courses: COURSES }

export const LOGIN = { teacher: TEACHER, courses: COURSES, token: 'token-demo-1' }

export const LESSONS_TODAY: Lesson[] = [
  {
    id: 'lesson-1',
    course_id: 'db',
    course_title: 'Базы данных',
    group_id: 'ИС-21',
    starts_at: '2026-12-02T09:00:00+09:00',
    ends_at: '2026-12-02T10:30:00+09:00',
    kind: 'практика',
    topic: 'SQL JOIN',
    room: 'А-305',
  },
  {
    id: 'lesson-2',
    course_id: 'da',
    course_title: 'Анализ данных',
    group_id: 'ПИ-22',
    starts_at: '2026-12-02T11:00:00+09:00',
    ends_at: '2026-12-02T12:30:00+09:00',
    kind: 'практика',
    topic: 'SQL JOIN',
    room: 'Б-204',
  },
]

export function apiError(status: number, code: string, message: string): StubResponse {
  return { status, body: { error: { code, message, details: {} } } }
}

/** The answers every signed-in screen asks for (header status line, profile). */
export const SIGNED_IN_ROUTES: Record<string, Handler> = {
  'GET /api/health': { body: HEALTH },
  'GET /api/model/usage': { body: MODEL_OFFLINE },
  'GET /api/me': { body: ME },
}
