// A draft opened from the chat has a way back to the chat: «Назад» returns to the same conversation,
// its replies and the composer's text as they were. While the draft's save is in flight, the step
// back waits for it, goes on once it lands and is dropped when it fails (the web's #24). A draft
// opened from «Ещё» → «Черновики» goes back to the list, as before.
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TOKEN_KEY } from '@/session'
import { DRAFT_S5, REPLY_S3 } from '../chat-fixtures'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS, PREVIEW_PENDING } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

const DRAFT_ID = REPLY_S3.drafts[1].id
const QUESTION = 'Подготовь план и задание по JOIN для ИС-21'
const TYPED = 'А срок сдачи — пятница'
const BUSY = 'Стенд сейчас занят другим запросом. Повторите через несколько секунд.'
const SAVED = { ...DRAFT_S5, current: { ...DRAFT_S5.current, version: 4, title: `${DRAFT_S5.current.title} — к среде` } }
const PREVIEW = { ...PREVIEW_PENDING, draft_id: DRAFT_ID, version: DRAFT_S5.current.version, content_hash: DRAFT_S5.current.content_hash }

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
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

/**
 * The S3 turn in the chat, a question typed for the next message, then the assignment's card
 * «Открыть». `patch` answers the draft's save.
 */
async function openDraftFromChat(patch: () => Promise<{ status?: number; body: unknown }> = async () => ({ body: SAVED })) {
  const server = stubServer({
    ...SIGNED_IN_ROUTES,
    'POST /api/chat': { body: REPLY_S3 },
    [`GET /api/conversations/${REPLY_S3.conversation_id}/messages`]: { body: { messages: [] } },
    [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_S5 },
    [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: { versions: [DRAFT_S5.current] } },
    [`POST /api/drafts/${DRAFT_ID}/preview`]: { body: PREVIEW },
    [`GET /api/previews/${PREVIEW.id}`]: { body: PREVIEW },
    [`PATCH /api/drafts/${DRAFT_ID}`]: patch,
  })
  await renderRouter('./src/app', { initialUrl: '/' })
  await act(async () => fireEvent.changeText(await screen.findByLabelText('Сообщение'), QUESTION))
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Отправить' })))
  await screen.findByTestId('reply-text')
  await act(async () => fireEvent.changeText(screen.getByLabelText('Сообщение'), TYPED))
  const user = userEvent.setup()
  await user.press(within(screen.getAllByTestId('draft-card')[1]).getByRole('button', { name: 'Открыть' }))
  await waitFor(() => expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`))
  await screen.findByRole('button', { name: 'Изменить' })
  return { ...server, user }
}

/** The chat is back on the S3 conversation, with its reply and the text typed before leaving. */
function expectTheSameConversation() {
  expect(screen).toHavePathname('/')
  expect(screen.getByText(QUESTION)).toBeOnTheScreen()
  expect(screen.getByTestId('reply-text')).toBeOnTheScreen()
  expect(screen.getAllByTestId('draft-card')).toHaveLength(2)
  expect(screen.getByLabelText('Сообщение').props.value).toBe(TYPED)
}

describe('a draft opened from the chat', () => {
  it('«Назад» returns to the chat, to the same conversation with its reply and the typed text', async () => {
    const { user } = await openDraftFromChat()
    await user.press(screen.getByRole('button', { name: 'Назад' }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    expectTheSameConversation()
  })

  it('its preview has «Назад» to the draft, and the draft «Назад» to the chat', async () => {
    const { user } = await openDraftFromChat()
    await user.press(screen.getByRole('button', { name: 'Подготовить публикацию' }))
    await waitFor(() => expect(screen).toHavePathname(`/drafts/preview/${PREVIEW.id}`))
    await user.press(await screen.findByRole('button', { name: 'Назад' }))
    await waitFor(() => expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`))
    await user.press(await screen.findByRole('button', { name: 'Назад' }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    expectTheSameConversation()
  })
})

describe('a draft opened from the chat: «Сохранить», then «Назад» at once', () => {
  async function saveAndLeave(answer: Answer) {
    const patch = held()
    const { requests, user } = await openDraftFromChat(async () => {
      await patch.promise
      return answer()
    })
    await user.press(screen.getByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByLabelText('Заголовок'), ' — к среде')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    await waitFor(() => expect(saveButton()).toBeBusy())
    await user.press(screen.getByRole('button', { name: 'Назад' }))
    // The step back waits for the save in flight, and nothing asks about leaving. The press is over
    // when `press` returns: the navigation handles it at once, so a step back not held is gone by now.
    expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`)
    expect(screen.getByTestId('draft-editor')).toBeOnTheScreen()
    expect(screen.queryByText(/Уйти без сохранения/)).toBeNull()
    await act(async () => patch.release())
    return { requests }
  }

  it('goes back to the same conversation once the save lands', async () => {
    const { requests } = await saveAndLeave(() => ({ body: SAVED }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    expectTheSameConversation()
    expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(1)
  })

  it('stays on the editor with the error and the typed text when the save fails', async () => {
    let saves = 0
    await saveAndLeave(() => (++saves === 1 ? (apiError(503, 'database_busy', BUSY) as { status: number; body: unknown }) : { body: SAVED }))
    expect(await screen.findByText(BUSY)).toBeOnTheScreen()
    expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`)
    expect(screen.getByTestId('draft-editor')).toBeOnTheScreen()
    expect(screen.getByLabelText('Заголовок').props.value).toBe(`${DRAFT_S5.current.title} — к среде`)
    // The step back went with the failed save, neither taken later nor kept for the next save:
    // once that save is over, saving again leaves the teacher on the draft, saved.
    await waitFor(() => expect(saveButton()).not.toBeBusy())
    await userEvent.setup().press(saveButton())
    expect(await screen.findByText(/^Сохранено/)).toBeOnTheScreen()
    expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`)
  })
})

describe('a draft opened from «Ещё» → «Черновики»', () => {
  it('«Назад» returns to the list, and from the list to «Ещё»', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/drafts': { body: { drafts: [DRAFT_ASSIGNMENT] } },
      [`GET /api/drafts/${DRAFT_ASSIGNMENT.id}`]: { body: DRAFT_ASSIGNMENT },
      [`GET /api/drafts/${DRAFT_ASSIGNMENT.id}/versions`]: { body: DRAFT_VERSIONS },
    })
    await renderRouter('./src/app', { initialUrl: '/more' })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Черновики' }))
    await user.press(await screen.findByText(DRAFT_ASSIGNMENT.current.title))
    await waitFor(() => expect(screen).toHavePathname(`/drafts/${DRAFT_ASSIGNMENT.id}`))
    await user.press(await screen.findByRole('button', { name: 'Назад' }))
    await waitFor(() => expect(screen).toHavePathname('/drafts'))
    expect(await screen.findByText(DRAFT_ASSIGNMENT.current.title)).toBeOnTheScreen()
    await user.press(await screen.findByRole('button', { name: 'Назад' }))
    await waitFor(() => expect(screen).toHavePathname('/more'))
    expect(screen.getByRole('button', { name: 'Черновики' })).toBeOnTheScreen()
  })
})

describe('a link straight to the drafts', () => {
  it('opens the list over the tabs, so «Назад» leads to the chat rather than nowhere', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/drafts': { body: { drafts: [DRAFT_ASSIGNMENT] } } })
    await renderRouter('./src/app', { initialUrl: '/drafts' })
    const user = userEvent.setup()
    await screen.findByText(DRAFT_ASSIGNMENT.current.title)
    await user.press(screen.getByRole('button', { name: 'Назад' }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    expect(await screen.findByLabelText('Сообщение')).toBeOnTheScreen()
  })
})
