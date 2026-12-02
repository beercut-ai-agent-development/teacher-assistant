// A 401 anywhere signs out: the sign-in screen, the token forgotten, and nothing of the session left
// on the screen or in the cache (the chat's replies of this session included).
import { focusManager, type QueryClient } from '@tanstack/react-query'
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import { chatKeys } from '@/api/queries'
import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TOKEN_KEY } from '@/session'
import { DRAFT_S5, REPLY_S3 } from '../chat-fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, LOGIN, SIGNED_IN_ROUTES, stubServer, type StubResponse } from '../server'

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

describe('a 401 while a draft opened from the chat is open, in its editor', () => {
  const DRAFT_ID = REPLY_S3.drafts[1].id
  const DRAFT_TITLE = DRAFT_S5.current.title
  /** The replies of this session's turns as the cache holds them (a conversation on the screen observes its own, empty or not). */
  const liveReplies = () => (mockClient?.getQueryCache().findAll({ queryKey: chatKeys.lives }) ?? []).filter(query => query.state.data !== undefined)

  beforeEach(() => {
    secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
    forgetAllEdits()
  })

  afterEach(() => {
    focusManager.setFocused(undefined)
  })

  /** The S3 turn in the chat, its assignment's card «Открыть», then «Изменить» and a word typed. */
  async function editTheDraftOpenedFromTheChat(draft: () => StubResponse, patch: () => StubResponse) {
    const server = stubServer({
      ...SIGNED_IN_ROUTES,
      'POST /api/auth/demo-login': { body: LOGIN },
      'POST /api/chat': { body: REPLY_S3 },
      [`GET /api/conversations/${REPLY_S3.conversation_id}/messages`]: { body: { messages: [] } },
      [`GET /api/drafts/${DRAFT_ID}`]: draft,
      [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: { versions: [DRAFT_S5.current] } },
      [`PATCH /api/drafts/${DRAFT_ID}`]: patch,
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await act(async () => fireEvent.changeText(await screen.findByLabelText('Сообщение'), 'Подготовь план и задание по JOIN для ИС-21'))
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Отправить' })))
    await screen.findByTestId('reply-text')
    const user = userEvent.setup()
    await user.press(within(screen.getAllByTestId('draft-card')[1]).getByRole('button', { name: 'Открыть' }))
    await waitFor(() => expect(screen).toHavePathname(`/drafts/${DRAFT_ID}`))
    await user.press(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByLabelText('Заголовок'), ' — к среде')
    expect(screen.getByTestId('draft-editor')).toBeOnTheScreen()
    expect(liveReplies()).not.toHaveLength(0)
    return { ...server, user }
  }

  /** The sign-in screen with nothing of the draft on it, the chat's replies gone, and gone after signing in again. */
  async function expectSignedOutWithNothingLeft(user: ReturnType<typeof userEvent.setup>) {
    expect(await screen.findByText('Войти в демо-роль')).toBeOnTheScreen()
    expect(screen).toHavePathname('/sign-in')
    await waitFor(() => expect(secureStoreMock.__peek(TOKEN_KEY)).toBeNull())
    expect(screen.queryByTestId('draft-editor')).toBeNull()
    expect(screen.queryAllByText(DRAFT_TITLE, { exact: false })).toHaveLength(0)
    expect(screen.queryByDisplayValue(`${DRAFT_TITLE} — к среде`)).toBeNull()
    expect(screen.queryByTestId('reply-text')).toBeNull()
    expect(liveReplies()).toHaveLength(0)

    await user.press(screen.getByRole('button', { name: 'Войти' }))
    expect(await screen.findByLabelText('Сообщение')).toBeOnTheScreen()
    expect(screen.queryByTestId('reply-text')).toBeNull()
    expect(screen.queryAllByTestId('draft-card')).toHaveLength(0)
    expect(liveReplies()).toHaveLength(0)
  }

  it('from its save (PATCH) signs out and leaves nothing of the draft or of the replies', async () => {
    const { requests, user } = await editTheDraftOpenedFromTheChat(() => ({ body: DRAFT_S5 }), () => UNAUTHORIZED)
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    await expectSignedOutWithNothingLeft(user)
    expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(1)
  })

  it('from a read of the draft on the return to the app signs out the same way', async () => {
    let draft: StubResponse = { body: DRAFT_S5 }
    const { requests, user } = await editTheDraftOpenedFromTheChat(() => draft, () => ({ body: DRAFT_S5 }))
    const reads = () => requests.filter(r => r.method === 'GET' && r.path === `/api/drafts/${DRAFT_ID}`).length
    const before = reads()
    draft = UNAUTHORIZED
    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => expect(reads()).toBe(before + 1))
    await expectSignedOutWithNothingLeft(user)
    expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(0)
  })
})
