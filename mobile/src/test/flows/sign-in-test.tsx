import { userEvent } from '@testing-library/react-native'
import { renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { AccessibilityInfo } from 'react-native'

import { TOKEN_KEY } from '@/session'
import { secureStoreMock } from '../secure-store'
import { apiError, HEALTH, LOGIN, SIGNED_IN_ROUTES, stubServer } from '../server'

describe('sign-in', () => {
  it('sends the chosen role and the code, stores the token and opens the tabs', async () => {
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'POST /api/auth/demo-login': { body: LOGIN },
    })
    const user = userEvent.setup()
    await renderRouter('./src/app', { initialUrl: '/' })

    await user.press(await screen.findByRole('radio', { name: /^Гость/ }))
    await user.type(screen.getByLabelText('Код доступа'), 'kafedra-dev')
    await user.press(screen.getByRole('button', { name: 'Войти' }))

    await screen.findByText('Спросите о занятиях или попросите подготовить материалы.')
    const login = requests.find(r => r.path === '/api/auth/demo-login')
    expect(login?.method).toBe('POST')
    expect(login?.body).toEqual({ teacher_id: 'teacher-guest', access_code: 'kafedra-dev' })
    expect(secureStoreMock.__peek(TOKEN_KEY)).toBe(LOGIN.token)
    // Every later request carries the token in the header, never in the URL.
    await waitFor(() => expect(requests.some(r => r.path === '/api/model/usage')).toBe(true))
    const usage = requests.find(r => r.path === '/api/model/usage')
    expect(usage?.headers.Authorization).toBe(`Bearer ${LOGIN.token}`)
    expect(requests.every(r => !r.path.includes(LOGIN.token))).toBe(true)
  })

  it('shows the server sentence for a wrong code and stays on the sign-in screen', async () => {
    stubServer({
      'GET /api/health': { body: HEALTH },
      'POST /api/auth/demo-login': apiError(401, 'invalid_credentials', 'Неверный преподаватель или код доступа.'),
    })
    const user = userEvent.setup()
    await renderRouter('./src/app', { initialUrl: '/' })

    await user.type(await screen.findByLabelText('Код доступа'), 'wrong')
    await user.press(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByText('Неверный преподаватель или код доступа.')).toBeOnTheScreen()
    expect(screen.getByText('Войти в демо-роль')).toBeOnTheScreen()
    expect(secureStoreMock.__peek(TOKEN_KEY)).toBeNull()
  })

  it('tells VoiceOver why signing in failed, once, when the line appears', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    stubServer({
      'GET /api/health': { body: HEALTH },
      'POST /api/auth/demo-login': apiError(401, 'invalid_credentials', 'Неверный преподаватель или код доступа.'),
    })
    const user = userEvent.setup()
    await renderRouter('./src/app', { initialUrl: '/' })

    await user.type(await screen.findByLabelText('Код доступа'), 'wrong')
    await user.press(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByText('Неверный преподаватель или код доступа.')).toBeOnTheScreen()
    expect(announce.mock.calls).toEqual([['Код доступа: Неверный преподаватель или код доступа.', { queue: true }]])
  })

  it('tells VoiceOver a failure that is not about the code, with what failed', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    stubServer({
      'GET /api/health': { body: HEALTH },
      'POST /api/auth/demo-login': apiError(500, 'internal_error', 'Внутренняя ошибка сервера. Повторите запрос позже.'),
    })
    const user = userEvent.setup()
    await renderRouter('./src/app', { initialUrl: '/' })

    await user.press(await screen.findByRole('button', { name: 'Войти' }))

    expect(await screen.findByText('Войти не удалось')).toBeOnTheScreen()
    expect(announce.mock.calls).toEqual([['Войти не удалось. Внутренняя ошибка сервера. Повторите запрос позже.', { queue: true }]])
  })

  it('tells VoiceOver again when a second «Войти» fails in the same words', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const spoken = 'Войти не удалось. Внутренняя ошибка сервера. Повторите запрос позже.'
    stubServer({
      'GET /api/health': { body: HEALTH },
      'POST /api/auth/demo-login': apiError(500, 'internal_error', 'Внутренняя ошибка сервера. Повторите запрос позже.'),
    })
    const user = userEvent.setup()
    await renderRouter('./src/app', { initialUrl: '/' })

    await user.press(await screen.findByRole('button', { name: 'Войти' }))
    expect(await screen.findByText('Войти не удалось')).toBeOnTheScreen()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Войти' })).not.toBeBusy())
    await user.press(screen.getByRole('button', { name: 'Войти' }))
    await waitFor(() => expect(announce.mock.calls).toEqual([[spoken, { queue: true }], [spoken, { queue: true }]]))
    expect(screen.getByText('Войти не удалось')).toBeOnTheScreen()
  })

  it('shows the stand time above the form', async () => {
    stubServer({ 'GET /api/health': { body: HEALTH } })
    await renderRouter('./src/app', { initialUrl: '/' })
    expect(await screen.findByText('Стенд работает, время стенда: среда, 2 декабря, 08:00')).toBeOnTheScreen()
  })
})
