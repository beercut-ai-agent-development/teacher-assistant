import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { api, ApiError, tokenStore } from '../api/client'
import { sessionValue } from '../api/storage'
import { deferred, json, renderSignedIn, stubApi, testProfile } from '../test/render'
import { AppProviders } from './providers'
import { useSession } from './session'

const unauthorized = () =>
  json(401, { error: { code: 'unauthorized', message: 'Требуется вход: токен отсутствует или недействителен.', details: {} } })

describe('session', () => {
  it('returns to sign-in on a 401 and back to the same screen after signing in again', async () => {
    const user = userEvent.setup()
    let scheduleAnswer = unauthorized
    renderSignedIn('/schedule', {
      'GET /api/schedule': () => scheduleAnswer(),
      'POST /api/auth/demo-login': () => json(200, { ...testProfile, token: 'fresh-token' }),
    })

    expect(await screen.findByRole('button', { name: 'Войти' })).toBeInTheDocument()
    expect(tokenStore.get()).toBeNull()
    expect(sessionValue.get('kafedra.session.teacher')).toBeNull()

    scheduleAnswer = () => json(200, { lessons: [] })
    await user.click(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Расписание' })).toBeInTheDocument()
    expect(tokenStore.get()).toBe('fresh-token')
  })

  it('ignores a late 401 for a token that is no longer the session token', async () => {
    const user = userEvent.setup()
    const late = deferred()
    stubApi({
      'GET /api/drafts': () => late.promise,
      'POST /api/auth/demo-login': () => json(200, { ...testProfile, token: 'fresh-token' }),
    })
    tokenStore.set('old-token')

    function Probe() {
      const { token, signIn } = useSession()
      return (
        <>
          <output aria-label="Токен">{token}</output>
          <button onClick={() => void signIn('teacher-demo')}>Войти снова</button>
        </>
      )
    }
    render(
      <AppProviders>
        <Probe />
      </AppProviders>,
    )

    const request = api.get('/api/drafts').catch((e: unknown) => e)
    await user.click(screen.getByRole('button', { name: 'Войти снова' }))
    expect(await screen.findByText('fresh-token')).toBeInTheDocument()

    await act(async () => {
      late.resolve(unauthorized())
      expect(await request).toBeInstanceOf(ApiError)
    })

    expect(tokenStore.get()).toBe('fresh-token')
    expect(screen.getByLabelText('Токен')).toHaveTextContent('fresh-token')
  })

  it('keeps working when the browser blocks sessionStorage', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    const user = userEvent.setup()
    stubApi({
      'GET /api/health': () => json(200, { status: 'ok', now: '2026-12-02T08:00:00+09:00' }),
      'POST /api/auth/demo-login': () => json(200, { ...testProfile, token: 'memory-token' }),
    })
    function Probe() {
      const { token, signIn } = useSession()
      return <button onClick={() => void signIn('teacher-demo')}>{token ?? 'Войти'}</button>
    }
    render(
      <AppProviders>
        <Probe />
      </AppProviders>,
    )

    await user.click(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByRole('button', { name: 'memory-token' })).toBeInTheDocument()
    expect(tokenStore.get()).toBe('memory-token')
  })
})
