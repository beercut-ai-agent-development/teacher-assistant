import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, safeFilename, setUnauthorizedHandler, tokenStore } from './client'

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function mockFetch(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
  setUnauthorizedHandler(null)
})

describe('api client', () => {
  it('sends the bearer token and parses the JSON body', async () => {
    tokenStore.set('secret-token')
    const fetchMock = mockFetch(jsonResponse(200, { status: 'ok' }))

    const result = await api.get<{ status: string }>('/api/me')

    expect(result).toEqual({ status: 'ok' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/me')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer secret-token')
  })

  it('sends a JSON body with post', async () => {
    const fetchMock = mockFetch(jsonResponse(200, {}))

    await api.post('/api/auth/demo-login', { teacher_id: 'teacher-demo' })

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe('{"teacher_id":"teacher-demo"}')
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json')
    expect(new Headers(init?.headers).has('Authorization')).toBe(false)
  })

  it('turns a 409 with details into an ApiError', async () => {
    tokenStore.set('t')
    mockFetch(
      jsonResponse(409, {
        error: {
          code: 'stale_confirmation',
          message: 'Подтверждение относится к устаревшей версии черновика.',
          details: { current_version: 3 },
        },
      }),
    )

    const error = await api.post('/api/previews/p1/confirm').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 409,
      code: 'stale_confirmation',
      message: 'Подтверждение относится к устаревшей версии черновика.',
      details: { current_version: 3 },
    })
  })

  it('turns a 500 without a body into an ApiError with a readable message', async () => {
    tokenStore.set('t')
    mockFetch(new Response(null, { status: 500 }))

    const error = await api.get('/api/drafts').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 500, code: 'internal_error', details: {} })
    expect((error as ApiError).message).not.toBe('')
  })

  it('signs the session out on a 401 to an authorized request', async () => {
    tokenStore.set('expired')
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    mockFetch(jsonResponse(401, { error: { code: 'unauthorized', message: 'Требуется вход.' } }))

    const error = await api.get('/api/me').catch((e: unknown) => e)

    expect(error).toMatchObject({ status: 401, code: 'unauthorized', isFromServer: true })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).toHaveBeenCalledWith('expired')
  })

  it('does not sign out when a sign-in attempt is refused', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    mockFetch(
      jsonResponse(401, {
        error: { code: 'invalid_credentials', message: 'Неверный преподаватель или код доступа.' },
      }),
    )

    await api.post('/api/auth/demo-login', { teacher_id: 'x' }).catch(() => undefined)

    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('reads the UTF-8 file name of a download from Content-Disposition', async () => {
    tokenStore.set('t')
    const fetchMock = mockFetch(
      new Response('slides', {
        status: 200,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'content-disposition':
            "attachment; filename=\"slides.pptx\"; filename*=UTF-8''%D0%A1%D0%BB%D0%B0%D0%B9%D0%B4%D1%8B%20JOIN.pptx",
        },
      }),
    )

    const { blob, filename } = await api.download('/api/files/f1')

    expect(filename).toBe('Слайды JOIN.pptx')
    expect(blob.size).toBe('slides'.length)
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer t')
  })

  it('falls back to the plain file name when there is no UTF-8 one', async () => {
    tokenStore.set('t')
    mockFetch(
      new Response('x', {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="report.txt"' },
      }),
    )

    const { filename } = await api.download('/api/files/f2')

    expect(filename).toBe('report.txt')
  })

  it('turns a 200 with a body that is not JSON into an ApiError', async () => {
    tokenStore.set('t')
    mockFetch(new Response('<html>proxy page</html>', { status: 200 }))

    const error = await api.get('/api/me').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 200, code: 'invalid_response', isFromServer: false })
  })

  it('marks a connection failure as not coming from the server', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')))

    const error = await api.get('/api/health').catch((e: unknown) => e)

    expect(error).toMatchObject({ status: 0, code: 'network_error', isFromServer: false })
  })

  it('uses the name from the path, without its query, when filename is empty', async () => {
    tokenStore.set('t')
    mockFetch(new Response('x', { status: 200, headers: { 'content-disposition': 'attachment; filename=""' } }))

    const { filename } = await api.download('/api/files/slides-1.pptx?inline=0')

    expect(filename).toBe('slides-1.pptx')
  })

  it('removes folders and parent references from a downloaded name', async () => {
    tokenStore.set('t')
    mockFetch(
      new Response('x', {
        status: 200,
        headers: { 'content-disposition': "attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd" },
      }),
    )

    const { filename } = await api.download('/api/files/f3')

    expect(filename).not.toMatch(/[\\/]|\.\./)
    expect(safeFilename('..\\отчёт.txt')).toBe('_отчёт.txt')
    expect(safeFilename('')).toBe('file')
  })
})
