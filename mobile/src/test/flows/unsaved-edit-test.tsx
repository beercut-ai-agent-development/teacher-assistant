// A 401 unmounts every signed-in screen. The text typed into the draft editor is kept outside the
// screen, so after signing in again the editor opens with it.
import { userEvent } from '@testing-library/react-native'
import { router } from 'expo-router'
import { act, renderRouter, screen } from 'expo-router/testing-library'

import { TEACHER_KEY, TOKEN_KEY } from '@/session'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, LOGIN, SIGNED_IN_ROUTES, stubServer } from '../server'

it('keeps the unsaved draft edit through a 401 and restores it for the same teacher', async () => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-expired')
  secureStoreMock.__seed(TEACHER_KEY, JSON.stringify(LOGIN.teacher))
  stubServer({
    ...SIGNED_IN_ROUTES,
    'POST /api/auth/demo-login': { body: LOGIN },
    'GET /api/drafts': { body: { drafts: [DRAFT_ASSIGNMENT] } },
    [`GET /api/drafts/${DRAFT_ASSIGNMENT.id}`]: { body: DRAFT_ASSIGNMENT },
    [`GET /api/drafts/${DRAFT_ASSIGNMENT.id}/versions`]: { body: DRAFT_VERSIONS },
    [`PATCH /api/drafts/${DRAFT_ASSIGNMENT.id}`]: apiError(401, 'unauthorized', 'Требуется вход: токен отсутствует или недействителен.'),
  })
  await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ASSIGNMENT.id}` })
  const user = userEvent.setup()
  await user.press(await screen.findByRole('button', { name: 'Изменить' }))
  await user.type(screen.getByLabelText('Заголовок'), ' — черновик к среде')
  await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])

  await user.press(await screen.findByRole('button', { name: 'Войти' }))
  await screen.findByText('Спросите о занятиях или попросите подготовить материалы.')
  // The tab bar is the system's (UIKit), out of the test's reach: «Ещё» is chosen as a tap on it does.
  await act(() => router.navigate('/more'))
  await user.press(await screen.findByRole('button', { name: 'Черновики' }))
  await user.press(await screen.findByText(DRAFT_ASSIGNMENT.current.title))
  await user.press(await screen.findByRole('button', { name: 'Изменить' }))
  expect(screen.getByText('Восстановлена несохранённая правка')).toBeOnTheScreen()
  expect(screen.getByLabelText('Заголовок').props.value).toBe(`${DRAFT_ASSIGNMENT.current.title} — черновик к среде`)
})
