// The one way the application talks to the backend: JSON over fetch with the bearer token,
// errors as ApiError. The token is held here in memory (the session keeps the persisted copy in
// SecureStore); nothing here logs it or puts it in a URL.
import { Directory, File, Paths } from 'expo-file-system'

import { ApiError, fallbackError, INVALID_RESPONSE_MESSAGE } from './errors'
import type { ErrorBody } from './types'

export { ApiError, errorMessage, isSourceUnavailable } from './errors'

/** Base URL of the backend. Dot access only: Expo inlines `process.env.EXPO_PUBLIC_*` this way. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8010').replace(/\/+$/, '')

let authToken: string | null = null
let unauthorizedHandler: ((sentToken: string) => void) | null = null

/** The session sets the token after sign-in and after reading it from SecureStore; null signs out. */
export function setAuthToken(token: string | null) {
  authToken = token
}

export function getAuthToken(): string | null {
  return authToken
}

/**
 * The session registers its sign-out here. It runs when an authorized request gets a 401 and
 * receives the token that request carried, so a late 401 for an old token can be ignored.
 */
export function setUnauthorizedHandler(handler: ((sentToken: string) => void) | null) {
  unauthorizedHandler = handler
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
          true,
        )
      }
    } catch {
      // Not JSON: fall through to the generic message.
    }
  }
  return fallbackError(response.status)
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = authToken
  if (token) headers.Authorization = `Bearer ${token}`
  let payload: BodyInit | undefined
  if (body instanceof FormData) {
    payload = body
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, { method, headers, body: payload })
  } catch {
    throw fallbackError(0)
  }

  if (!response.ok) {
    const error = await readError(response)
    if (response.status === 401 && token) unauthorizedHandler?.(token)
    throw error
  }
  return response
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await send(method, path, body)
  if (response.status === 204) return undefined as T
  const text = await response.text()
  if (!text) return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ApiError(response.status, 'invalid_response', INVALID_RESPONSE_MESSAGE)
  }
}

/** A file name safe to save: no folders, no parent references, no control characters. */
export function safeFilename(name: string, fallback = 'file'): string {
  const cleaned = name
    .replace(/[\\/]/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .replace(/^\.+/, '')
  return cleaned || fallback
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
  const name = plain ? (plain[2] ?? plain[1]).trim() : ''
  return name || null
}

/**
 * The folder downloaded files are written to: a folder of its own in the cache, so signing out
 * can remove everything the previous teacher saved with one call.
 */
export function downloadsDirectory(): Directory {
  return new Directory(Paths.cache, 'downloads')
}

/** Removes every downloaded file. Never throws: a file the system already removed is fine. */
export function clearDownloads() {
  try {
    const folder = downloadsDirectory()
    if (folder.exists) folder.delete()
  } catch {
    // Nothing to remove, or the cache is being cleaned by the system right now.
  }
}

export interface DownloadedFile {
  /** The file written to the cache directory; pass `file.uri` to the share sheet. */
  file: File
  filename: string
  mimeType: string | null
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  /** Fetches a file with the bearer header and writes it to the downloads folder under the server's name. */
  async download(path: string): Promise<DownloadedFile> {
    const response = await send('GET', path)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const fallback = path.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? 'file'
    const named = filenameFromDisposition(response.headers.get('Content-Disposition')) ?? fallback
    const filename = safeFilename(named, safeFilename(fallback))
    const folder = downloadsDirectory()
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true })
    const file = new File(folder, filename)
    file.create({ overwrite: true })
    await file.write(bytes)
    return { file, filename, mimeType: response.headers.get('Content-Type') }
  },
}
