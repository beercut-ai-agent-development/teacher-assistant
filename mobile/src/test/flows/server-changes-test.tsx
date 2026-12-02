// What the server changed after the working screens were built: a busy database answers 503
// `database_busy` with a sentence of its own, and a save the teacher leaves while it is in flight
// is carried out if it lands and kept for the next opening if it fails (the web's #24). The phone
// never asks «Уйти без сохранения?»: the typed text lives outside the screen.
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'

import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TOKEN_KEY } from '@/session'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

const DRAFT_ID = DRAFT_ASSIGNMENT.id
const BUSY = 'Стенд сейчас занят другим запросом. Повторите через несколько секунд.'
const SAVED = { ...DRAFT_ASSIGNMENT, current: { ...DRAFT_ASSIGNMENT.current, version: 3, title: `${DRAFT_ASSIGNMENT.current.title} — к среде` } }

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
  // Typed text lives outside the screens, for the whole process: each test starts with none.
  forgetAllEdits()
})

function held() {
  let release: () => void = () => undefined
  const promise = new Promise<void>(resolve => {
    release = resolve
  })
  return { promise, release }
}

describe('a busy database', () => {
  it('leaves a draft save unsaved with the server sentence, and does not try again by itself', async () => {
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
      [`PATCH /api/drafts/${DRAFT_ID}`]: apiError(503, 'database_busy', BUSY),
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByLabelText('Заголовок'), ' — к среде')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])

    expect(await screen.findByText(BUSY)).toBeOnTheScreen()
    expect(screen.getByText('Не сохранено')).toBeOnTheScreen()
    expect(screen.getByLabelText('Заголовок').props.value).toBe(`${DRAFT_ASSIGNMENT.current.title} — к среде`)
    await act(async () => undefined)
    expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(1)
  })
})

describe('«Сохранить», then leaving at once', () => {
  async function saveAndLeave(answer: () => { status?: number; body: unknown }) {
    const patch = held()
    let draft: typeof DRAFT_ASSIGNMENT = DRAFT_ASSIGNMENT
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/drafts': () => ({ body: { drafts: [draft] } }),
      [`GET /api/drafts/${DRAFT_ID}`]: () => ({ body: draft }),
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
      [`PATCH /api/drafts/${DRAFT_ID}`]: async () => {
        await patch.promise
        const result = answer()
        if (!result.status) draft = SAVED
        return result
      },
    })
    await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByLabelText('Заголовок'), ' — к среде')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    // No question about leaving: the screen goes back at once while the save is in flight.
    await user.press(screen.getByRole('button', { name: 'Назад' }))
    await screen.findByText(/черновик/)
    expect(screen.queryByText(/Уйти без сохранения/)).toBeNull()
    await act(async () => patch.release())
    return user
  }

  it('a save that lands is carried out: the draft opens at its new version with nothing to restore', async () => {
    const user = await saveAndLeave(() => ({ body: SAVED }))
    await user.press(await screen.findByText(SAVED.current.title))
    await waitFor(() => expect(screen.getByTestId('draft-version')).toHaveTextContent('Версия 3'))
    await user.press(screen.getByRole('button', { name: 'Изменить' }))
    expect(screen.queryByText('Восстановлена несохранённая правка')).toBeNull()
    expect(screen.getByLabelText('Заголовок').props.value).toBe(SAVED.current.title)
  })

  it('a save that fails keeps the typed text for the next opening of the editor', async () => {
    const user = await saveAndLeave(() => apiError(503, 'database_busy', BUSY) as { status: number; body: unknown })
    await user.press(await screen.findByText(DRAFT_ASSIGNMENT.current.title))
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    expect(screen.getByText('Восстановлена несохранённая правка')).toBeOnTheScreen()
    expect(screen.getByLabelText('Заголовок').props.value).toBe(`${DRAFT_ASSIGNMENT.current.title} — к среде`)
  })
})
