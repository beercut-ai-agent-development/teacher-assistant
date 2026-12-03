import type { QueryClient } from '@tanstack/react-query'
import { userEvent } from '@testing-library/react-native'
import { router } from 'expo-router'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { File } from 'expo-file-system'

import { downloadsDirectory } from '@/api/client'
import { TOKEN_KEY } from '@/session'
import { fileSystemMock } from '../file-system'
import { secureStoreMock } from '../secure-store'
import { LESSONS_TODAY, LOGIN, SIGNED_IN_ROUTES, stubServer } from '../server'

// The root layout makes its own query client; keep a handle on it to look into the cache.
let mockClient: QueryClient | null = null
jest.mock('@/api/query-client', () => {
  const actual = jest.requireActual('@/api/query-client')
  return {
    ...actual,
    createQueryClient: () => {
      mockClient = actual.createQueryClient()
      return mockClient
    },
  }
})

describe('sign-out', () => {
  it('leaves nothing of the previous teacher: no cached answers, no downloaded files, no token', async () => {
    secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/schedule': { body: { lessons: LESSONS_TODAY } } })
    await renderRouter('./src/app', { initialUrl: '/schedule' })
    const user = userEvent.setup()
    await screen.findByTestId('lesson-lesson-1')
    // A presentation saved earlier through the share sheet.
    await new File(downloadsDirectory(), 'SQL JOIN, ИС-21.pptx').write('pptx')
    expect(fileSystemMock.__files()).toHaveLength(1)
    expect(mockClient?.getQueryCache().findAll({ queryKey: ['schedule'] }).length).toBeGreaterThan(0)

    // The tab bar is the system's (UIKit), out of the test's reach: «Ещё» is chosen as a tap on it does.
    await act(() => router.navigate('/more'))
    await screen.findByText('Публикации')
    await user.press(screen.getByRole('button', { name: /^Выйти/ }))

    expect(await screen.findByText('Войти в демо-роль')).toBeOnTheScreen()
    const left = mockClient?.getQueryCache().getAll().map(query => query.queryKey[0]) ?? []
    expect(left.filter(key => key !== 'health')).toEqual([])
    await waitFor(() => expect(fileSystemMock.__files()).toEqual([]))
    expect(secureStoreMock.__peek(TOKEN_KEY)).toBeNull()
  })

  it('finishes forgetting the old token before the next sign-in stores the new one', async () => {
    secureStoreMock.__seed(TOKEN_KEY, 'token-old')
    // A slow keychain: the delete of the old token lands after the sign-in has started.
    let releaseDelete: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      releaseDelete = resolve
    })
    const realDelete = secureStoreMock.deleteItemAsync.getMockImplementation()!
    secureStoreMock.deleteItemAsync.mockImplementation(async (key: string) => {
      await gate
      return realDelete(key)
    })
    stubServer({ ...SIGNED_IN_ROUTES, 'POST /api/auth/demo-login': { body: LOGIN } })
    await renderRouter('./src/app', { initialUrl: '/more' })
    const user = userEvent.setup()
    await screen.findByText('Публикации')

    await user.press(screen.getByRole('button', { name: /^Выйти/ }))
    await user.press(await screen.findByRole('button', { name: 'Войти' }))
    // The sign-in waits for the keychain; then the delete finishes and the new token is written.
    expect(screen.getByRole('button', { name: 'Войти' })).toBeBusy()
    await act(async () => releaseDelete())
    await screen.findByText('Спросите о занятиях или попросите подготовить материалы.')
    expect(secureStoreMock.__peek(TOKEN_KEY)).toBe(LOGIN.token)
    secureStoreMock.deleteItemAsync.mockImplementation(realDelete)
  })
})
