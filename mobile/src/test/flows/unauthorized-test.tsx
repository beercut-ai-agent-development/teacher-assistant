import { renderRouter, screen, waitFor } from 'expo-router/testing-library'

import { TOKEN_KEY } from '@/session'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

const UNAUTHORIZED = apiError(401, 'unauthorized', 'Требуется вход: токен отсутствует или недействителен.')

describe('a 401 anywhere', () => {
  it('on the schedule query returns to the sign-in screen and forgets the token', async () => {
    secureStoreMock.__seed(TOKEN_KEY, 'expired-token')
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/schedule': UNAUTHORIZED })
    await renderRouter('./src/app', { initialUrl: '/schedule' })

    expect(await screen.findByText('Войти в демо-роль')).toBeOnTheScreen()
    await waitFor(() => expect(secureStoreMock.__peek(TOKEN_KEY)).toBeNull())
  })

  it('on the header status query returns to the sign-in screen too', async () => {
    secureStoreMock.__seed(TOKEN_KEY, 'expired-token')
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/model/usage': UNAUTHORIZED })
    await renderRouter('./src/app', { initialUrl: '/more' })

    expect(await screen.findByText('Войти в демо-роль')).toBeOnTheScreen()
  })
})
