// The one way the application talks to the backend: JSON over fetch, the bearer token from
// sessionStorage, errors as ApiError. Nothing here logs the token or puts it in a URL.
import type { ErrorBody } from './types'

const TOKEN_KEY = 'kafedra.session.token'

/** The bearer token of the signed-in teacher, kept for the browser tab only. */
export const tokenStore = {
  get(): string | null {
    return sessionStorage.getItem(TOKEN_KEY)
  },
  set(token: string) {
    sessionStorage.setItem(TOKEN_KEY, token)
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY)
  },
}

/** A failed request: the HTTP status and the `{code, message, details}` the server sent. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

let unauthorizedHandler: (() => void) | null = null

/** The session registers its sign-out here; it runs when an authorized request gets a 401. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler
}

function fallbackError(status: number): ApiError {
  if (status === 0) {
    return new ApiError(0, 'network_error', 'Нет связи с сервером. Проверьте, что он запущен, и повторите.')
  }
  if (status >= 500) {
    return new ApiError(status, 'internal_error', `Сервер не смог выполнить запрос (код ${status}). Повторите позже.`)
  }
  return new ApiError(status, 'http_error', `Запрос не выполнен (код ${status}).`)
}

async function readError(response: Response): Promise<ApiError> {
  const text = await response.text().catch(() => '')
  if (text) {
    try {
      const body = JSON.parse(text) as Partial<ErrorBody>
      const error = body.error
      if (error && typeof error.code === 'string') {
        const fallback = fallbackError(response.status)
        return new ApiError(
          response.status,
          error.code,
          typeof error.message === 'string' && error.message ? error.message : fallback.message,
          error.details ?? {},
        )
      }
    } catch {
      // Not JSON: fall through to the generic message.
    }
  }
  return fallbackError(response.status)
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers = new Headers()
  const token = tokenStore.get()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  let payload: BodyInit | undefined
  if (body instanceof FormData) {
    payload = body
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    payload = JSON.stringify(body)
  }

  let response: Response
  try {
    response = await fetch(path, { method, headers, body: payload })
  } catch {
    throw fallbackError(0)
  }

  if (!response.ok) {
    const error = await readError(response)
    if (response.status === 401 && token) unauthorizedHandler?.()
    throw error
  }
  return response
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await send(method, path, body)
  if (response.status === 204) return undefined as T
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** The file name from `Content-Disposition`, preferring the RFC 5987 UTF-8 form. */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header)
  if (extended) {
    try {
      return decodeURIComponent(extended[2].trim().replace(/^"|"$/g, ''))
    } catch {
      // A malformed escape: use the plain name below.
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header)
  if (plain) return (plain[2] ?? plain[1]).trim()
  return null
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  /** Fetches a file with the bearer header; the caller saves the blob. */
  async download(path: string): Promise<{ blob: Blob; filename: string }> {
    const response = await send('GET', path)
    const blob = await response.blob()
    const fallback = path.split('/').filter(Boolean).pop() ?? 'file'
    return { blob, filename: filenameFromDisposition(response.headers.get('Content-Disposition')) ?? fallback }
  },
}
