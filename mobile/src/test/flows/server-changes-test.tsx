// What the server changed after the working screens were built: a busy database answers 503
// `database_busy` with a sentence of its own; and the web's #24: leaving an editor while its save is
// in flight waits for the save, goes on once it lands and is dropped when it fails, so the teacher
// stays with the error and the typed text. Nothing asks «Уйти без сохранения?» about a save.
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'

import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TOKEN_KEY } from '@/session'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS, MATERIAL } from '../fixtures'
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

/** «Сохранить» is busy while the screen shows the save in flight. */
const saveButton = () => screen.getAllByRole('button', { name: 'Сохранить' })[0]

type Answer = () => { status?: number; body: unknown }
const busy: Answer = () => apiError(503, 'database_busy', BUSY) as { status: number; body: unknown }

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

describe('the draft editor: «Сохранить», then «Назад» at once', () => {
  async function saveAndLeave(answer: Answer) {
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
    await waitFor(() => expect(saveButton()).toBeBusy())
    await user.press(screen.getByRole('button', { name: 'Назад' }))
    // The step back waits for the save in flight, and nothing asks about leaving. The press is over
    // when `press` returns: the navigation handles it at once, so a step back not held is gone by now.
    expect(screen.getByTestId('draft-editor')).toBeOnTheScreen()
    expect(screen.queryByText(/Уйти без сохранения/)).toBeNull()
    await act(async () => patch.release())
    return user
  }

  it('goes back once the save lands; the draft opens at its new version with nothing to restore', async () => {
    const user = await saveAndLeave(() => ({ body: SAVED }))
    await waitFor(() => expect(screen.queryByTestId('draft-editor')).toBeNull())
    await user.press(await screen.findByText(SAVED.current.title))
    await waitFor(() => expect(screen.getByTestId('draft-version')).toHaveTextContent('Версия 3'))
    await user.press(screen.getByRole('button', { name: 'Изменить' }))
    expect(screen.queryByText('Восстановлена несохранённая правка')).toBeNull()
    expect(screen.getByLabelText('Заголовок').props.value).toBe(SAVED.current.title)
  })

  it('stays on the editor with the error and the typed text when the save fails', async () => {
    let saves = 0
    const user = await saveAndLeave(() => (++saves === 1 ? busy() : { body: SAVED }))
    expect(await screen.findByText(BUSY)).toBeOnTheScreen()
    expect(screen.getByTestId('draft-editor')).toBeOnTheScreen()
    expect(screen.getByLabelText('Заголовок').props.value).toBe(`${DRAFT_ASSIGNMENT.current.title} — к среде`)
    // The step back went with the failed save, neither taken later nor kept for the next save:
    // once that save is over, saving again leaves the teacher on the draft, saved.
    await waitFor(() => expect(saveButton()).not.toBeBusy())
    await user.press(saveButton())
    expect(await screen.findByText(/^Сохранено/)).toBeOnTheScreen()
    expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`)
  })
})

describe('the material editor: «Сохранить», then «Назад» at once', () => {
  const ADDED = '\nНовая строка.'

  async function saveAndLeave(answer: Answer) {
    const put = held()
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/materials/db/praktika-4': { body: MATERIAL },
      'PUT /api/materials/db/praktika-4': async () => {
        await put.promise
        return answer()
      },
    })
    await renderRouter('./src/app', { initialUrl: '/more/materials/db/praktika-4' })
    await screen.findByText('Задание')
    const user = userEvent.setup()
    await user.press(screen.getAllByRole('button', { name: 'Изменить' })[0])
    await user.type(screen.getByLabelText('Текст документа'), ADDED)
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    await waitFor(() => expect(saveButton()).toBeBusy())
    await user.press(screen.getByRole('button', { name: 'Назад' }))
    expect(screen.getByLabelText('Текст документа')).toBeOnTheScreen()
    expect(screen.queryByText(/Уйти без сохранения/)).toBeNull()
    await act(async () => put.release())
  }

  it('goes back once the save lands', async () => {
    await saveAndLeave(() => ({ body: { anchors: ['db/praktika-4#intro'] } }))
    await waitFor(() => expect(screen.queryByLabelText('Текст документа')).toBeNull())
    expect(await screen.findByText('Журнал действий')).toBeOnTheScreen()
  })

  it('stays on the editor with the error and the typed text when the save fails', async () => {
    let saves = 0
    await saveAndLeave(() => (++saves === 1 ? busy() : { body: { anchors: ['db/praktika-4#intro'] } }))
    expect(await screen.findByText(BUSY)).toBeOnTheScreen()
    expect(screen.getByLabelText('Текст документа').props.value).toBe(`${MATERIAL.markdown}${ADDED}`)
    // The step back went with the failed save: saving again leaves the teacher on the document, saved.
    await waitFor(() => expect(saveButton()).not.toBeBusy())
    await userEvent.setup().press(saveButton())
    expect(await screen.findByText('Сохранено')).toBeOnTheScreen()
    expect(screen).toHavePathname('/more/materials/db/praktika-4')
  })
})
