// The one place that decides which sentence an error shows. The server's Russian message wins
// whenever the response carried one; otherwise one safe sentence for the kind of failure.

/** A failed request: the HTTP status and the `{code, message, details}` the server sent. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>
  /** True when the server itself sent the code; false for a dropped connection or an unreadable answer. */
  readonly isFromServer: boolean

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
    isFromServer = false,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.isFromServer = isFromServer
  }
}

/** The error a request gets when no usable answer came back; the sentences match the web client. */
export function fallbackError(status: number): ApiError {
  if (status === 0) {
    return new ApiError(0, 'network_error', 'Нет связи с сервером. Проверьте, что он запущен, и повторите.')
  }
  if (status >= 500) {
    return new ApiError(status, 'internal_error', `Сервер не смог выполнить запрос (код ${status}). Повторите позже.`)
  }
  return new ApiError(status, 'http_error', `Запрос не выполнен (код ${status}).`)
}

export const INVALID_RESPONSE_MESSAGE = 'Сервер прислал ответ, который не удалось прочитать.'

/** The server's sentence for a work over its limit (`submission_too_large`, app/api/errors.py). */
export const SUBMISSION_TOO_LARGE_MESSAGE = 'Работа больше 64 КБ.'

/** A sentence for anything thrown: ApiError messages as given, everything else one safe sentence. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'Что-то пошло не так. Повторите попытку.'
}

/** True when the error says a data source of the stand (schedule, materials) is down. */
export function isSourceUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'source_unavailable'
}
