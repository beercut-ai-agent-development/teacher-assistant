import { api, ApiError, filenameFromDisposition, safeFilename, setAuthToken, setUnauthorizedHandler } from './client'
import { errorMessage } from './errors'

afterEach(() => {
  setAuthToken(null)
  setUnauthorizedHandler(null)
})

function respond(status: number, text: string) {
  globalThis.fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
  })) as unknown as typeof fetch
}

describe('api client', () => {
  it('keeps the server code and Russian sentence', async () => {
    respond(409, JSON.stringify({ error: { code: 'stale_confirmation', message: 'Версия устарела.', details: { x: 1 } } }))
    const error = await api.post('/api/previews/1/confirm').catch(e => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, code: 'stale_confirmation', message: 'Версия устарела.', isFromServer: true })
  })

  it('says one safe sentence when the server is unreachable or answers without a body', async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError('Network request failed')
    }) as unknown as typeof fetch
    expect(errorMessage(await api.get('/api/me').catch(e => e))).toBe(
      'Нет связи с сервером. Проверьте, что он запущен, и повторите.',
    )
    respond(502, '<html>Bad gateway</html>')
    expect(errorMessage(await api.get('/api/me').catch(e => e))).toBe(
      'Сервер не смог выполнить запрос (код 502). Повторите позже.',
    )
    expect(errorMessage(new Error('boom'))).toBe('Что-то пошло не так. Повторите попытку.')
  })

  it('reports a 401 with the token the request carried, and only for authorized requests', async () => {
    const handler = jest.fn()
    setUnauthorizedHandler(handler)
    respond(401, JSON.stringify({ error: { code: 'invalid_credentials', message: 'Неверный код.' } }))
    await api.post('/api/auth/demo-login', {}).catch(() => undefined)
    expect(handler).not.toHaveBeenCalled()

    setAuthToken('t-1')
    await api.get('/api/me').catch(() => undefined)
    expect(handler).toHaveBeenCalledWith('t-1')
  })

  it('reads file names from Content-Disposition safely', () => {
    expect(filenameFromDisposition("attachment; filename*=UTF-8''%D0%A1%D0%BB%D0%B0%D0%B9%D0%B4%D1%8B.pptx")).toBe('Слайды.pptx')
    expect(filenameFromDisposition('attachment; filename="join.pptx"')).toBe('join.pptx')
    expect(safeFilename('../../etc/passwd')).toBe('_._etc_passwd')
  })
})
