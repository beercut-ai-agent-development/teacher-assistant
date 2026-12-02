import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tokenStore } from '../../api/client'
import { json, renderRoutes, stubApi } from '../../test/render'
import { LoginPage } from './LoginPage'

const health = () => json(200, { status: 'ok', now: '2026-12-02T08:00:00+09:00' })

const profile = {
  token: 'issued-token',
  teacher: { id: 'teacher-guest', name: 'Гость' },
  courses: [{ id: 'da', title: 'Анализ данных', can_publish: false, groups: ['ПИ-22'] }],
}

function renderLogin() {
  return renderRoutes(
    [
      { path: '/login', element: <LoginPage /> },
      { path: '/', element: <p>Главный экран</p> },
    ],
    '/login',
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('LoginPage', () => {
  it('sends the chosen role and the access code, then opens the app', async () => {
    const user = userEvent.setup()
    const fetchMock = stubApi({
      'GET /api/health': health,
      'POST /api/auth/demo-login': () => json(200, profile),
    })
    renderLogin()

    await user.click(screen.getByRole('checkbox', { name: /Гость/ }))
    await user.type(screen.getByLabelText(/Код доступа/), 'stand-42')
    await user.click(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByText('Главный экран')).toBeInTheDocument()
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/demo-login')
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      teacher_id: 'teacher-guest',
      access_code: 'stand-42',
    })
    expect(tokenStore.get()).toBe('issued-token')
  })

  it('does not send an empty access code', async () => {
    const user = userEvent.setup()
    const fetchMock = stubApi({
      'GET /api/health': health,
      'POST /api/auth/demo-login': () => json(200, { ...profile, teacher: { id: 'teacher-demo', name: 'Демо' } }),
    })
    renderLogin()

    await user.click(screen.getByRole('button', { name: 'Войти' }))

    await screen.findByText('Главный экран')
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/demo-login')
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ teacher_id: 'teacher-demo' })
  })

  it('shows the server message on invalid_credentials and keeps the typed code', async () => {
    const user = userEvent.setup()
    stubApi({
      'GET /api/health': health,
      'POST /api/auth/demo-login': () =>
        json(401, {
          error: {
            code: 'invalid_credentials',
            message: 'Неверный преподаватель или код доступа.',
            details: {},
          },
        }),
    })
    renderLogin()

    const code = screen.getByLabelText(/Код доступа/)
    await user.type(code, 'wrong-code')
    await user.click(screen.getByRole('button', { name: 'Войти' }))

    // The message is the code field's own status (Astryx also copies it into its live region
    // a frame later, so the field's accessible description is the stable place to read it).
    await waitFor(() => expect(code).toHaveAccessibleDescription(/Неверный преподаватель или код доступа\./))
    expect(code).toHaveValue('wrong-code')
    expect(tokenStore.get()).toBeNull()
    await waitFor(() => expect(screen.queryByText('Главный экран')).not.toBeInTheDocument())
  })

  it('does not mount the animated background when the user prefers reduced motion', async () => {
    stubApi({ 'GET /api/health': health })
    vi.spyOn(window, 'matchMedia').mockImplementation(
      query =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
    const { container } = renderLogin()

    expect(await screen.findByRole('heading', { level: 1, name: 'Помощник преподавателя' })).toBeInTheDocument()
    expect(container.ownerDocument.querySelector('canvas')).toBeNull()
  })
})
