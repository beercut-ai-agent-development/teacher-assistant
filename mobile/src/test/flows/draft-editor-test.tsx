// The draft editor pins the version it opened: a change made elsewhere (the chat can make one)
// is never overwritten, and the dirty check compares instants, not the deadline's string form.
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen } from 'expo-router/testing-library'

import { TOKEN_KEY } from '@/session'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { SIGNED_IN_ROUTES, stubServer } from '../server'

const DRAFT_ID = DRAFT_ASSIGNMENT.id

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

describe('the draft editor', () => {
  it('does not save over a draft that changed elsewhere and offers the current version', async () => {
    let draft: typeof DRAFT_ASSIGNMENT = DRAFT_ASSIGNMENT
    const changed = {
      ...DRAFT_ASSIGNMENT,
      current: { ...DRAFT_ASSIGNMENT.current, version: 3, title: 'Практика 4 (изменено в чате)' },
    }
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: () => ({ body: draft }),
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
      [`PATCH /api/drafts/${DRAFT_ID}`]: { body: changed },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByLabelText('Текст'), '\nМоя строка.')

    // The chat changes the draft; the screen reads it again.
    draft = changed
    await act(async () => screen.getByTestId('draft-scroll').props.refreshControl.props.onRefresh())

    expect(await screen.findByText('Черновик изменился, пока вы его правили')).toBeOnTheScreen()
    expect(screen.getByText(/Сейчас версия 3\./)).toBeOnTheScreen()
    // The teacher's text is still in the field to copy.
    expect(screen.getByLabelText('Текст').props.value).toContain('Моя строка.')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    expect(requests.some(r => r.method === 'PATCH')).toBe(false)

    await user.press(screen.getByRole('button', { name: 'Открыть актуальную версию' }))
    expect(await screen.findByText('Практика 4 (изменено в чате)')).toBeOnTheScreen()
    expect(screen.getByTestId('draft-version')).toHaveTextContent('Версия 3')
  })

  it('a deadline written differently for the same instant is not a change', async () => {
    const sameInstant = { ...DRAFT_ASSIGNMENT, current: { ...DRAFT_ASSIGNMENT.current, deadline: '2026-12-06T18:00:00.000+09:00' } }
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: { body: sameInstant },
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    // Nothing typed: cancelling asks nothing, and saving sends nothing.
    await user.press(screen.getAllByRole('button', { name: 'Отменить правку' })[0])
    expect(screen.queryByText('Отменить правку?')).toBeNull()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    expect(screen.queryByText('Восстановлена несохранённая правка')).toBeNull()
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    expect(requests.some(r => r.method === 'PATCH')).toBe(false)
  })

  it('keeps «Сохранить» in the header while editing, so the keyboard never hides it', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    expect((await screen.findAllByTestId('header-save'))[0]).toBeOnTheScreen()
  })
})
