// The preview screen's states that come from the server rather than from a tap: a cancel and the
// way forward from it, a remounted screen whose preview was settled elsewhere, an outdated answer
// that survives the background refresh, and a confirmation held until the draft's version is known.
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { AccessibilityInfo } from 'react-native'

import { TOKEN_KEY } from '@/session'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS, PREVIEW_PENDING, STALE_CONFIRMATION } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

const DRAFT_ID = DRAFT_ASSIGNMENT.id
const PREVIEW_ID = PREVIEW_PENDING.id
const NEXT_PREVIEW = { ...PREVIEW_PENDING, id: 'prv_next00000001' }

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

function routes(preview: () => typeof PREVIEW_PENDING, extra: Parameters<typeof stubServer>[0] = {}) {
  return {
    ...SIGNED_IN_ROUTES,
    [`GET /api/previews/${PREVIEW_ID}`]: () => ({ body: preview() }),
    [`GET /api/previews/${NEXT_PREVIEW.id}`]: { body: NEXT_PREVIEW },
    [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
    [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
    [`POST /api/drafts/${DRAFT_ID}/preview`]: { body: NEXT_PREVIEW },
    ...extra,
  }
}

describe('cancelling a preview', () => {
  it('sends the cancel, shows no stamp, says it is cancelled, and «Подготовить заново» prepares a new preview', async () => {
    let preview = PREVIEW_PENDING
    const { requests } = stubServer(
      routes(() => preview, {
        [`POST /api/previews/${PREVIEW_ID}/cancel`]: () => {
          preview = { ...PREVIEW_PENDING, status: 'cancelled' }
          return { body: preview }
        },
      }),
    )
    await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Отменить' }))

    expect(await screen.findByText('Публикация отменена')).toBeOnTheScreen()
    expect(requests.filter(r => r.method === 'POST' && r.path === `/api/previews/${PREVIEW_ID}/cancel`)).toHaveLength(1)
    expect(screen.queryByTestId('stamp')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()

    await user.press(screen.getByRole('button', { name: 'Подготовить заново' }))
    await waitFor(() => expect(requests.some(r => r.method === 'POST' && r.path === `/api/drafts/${DRAFT_ID}/preview`)).toBe(true))
    // The new preview replaces the cancelled one on the screen and waits for confirmation.
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
    expect(screen.queryByText('Публикация отменена')).toBeNull()
    expect(screen).toHavePathname(`/drafts/preview/${NEXT_PREVIEW.id}`)
  })
})

describe('a preview the server has already settled', () => {
  const STATES = [
    { status: 'confirmed', text: 'Эта версия уже опубликована' },
    { status: 'cancelled', text: 'Публикация отменена' },
    { status: 'stale', text: 'Версия устарела: текст меняли или публикацию отменили' },
  ] as const

  for (const state of STATES) {
    it(`offers no confirmation when the server answers ${state.status}`, async () => {
      stubServer(routes(() => ({ ...PREVIEW_PENDING, status: state.status })))
      await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
      expect(await screen.findByText(state.text)).toBeOnTheScreen()
      expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull()
    })
  }

  it('keeps the outdated message after 409 once the background refresh has settled', async () => {
    let preview = PREVIEW_PENDING
    const { requests } = stubServer(
      routes(() => preview, {
        [`POST /api/previews/${PREVIEW_ID}/confirm`]: () => {
          preview = { ...PREVIEW_PENDING, status: 'stale' }
          return { status: 409, body: STALE_CONFIRMATION }
        },
      }),
    )
    await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Версия устарела: текст меняли или публикацию отменили')).toBeOnTheScreen()
    await waitFor(() => expect(requests.filter(r => r.path === `/api/previews/${PREVIEW_ID}`).length).toBeGreaterThanOrEqual(2))
    await act(async () => undefined)
    expect(screen.getByText('Версия устарела: текст меняли или публикацию отменили')).toBeOnTheScreen()
    expect(screen.getByText('Актуальная версия — 4. Ничего не опубликовано.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('«Подготовить заново» on an outdated preview prepares the current version', async () => {
    const { requests } = stubServer(routes(() => ({ ...PREVIEW_PENDING, status: 'stale' })))
    await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Подготовить заново' }))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
    expect(requests.filter(r => r.method === 'POST' && r.path === `/api/drafts/${DRAFT_ID}/preview`)).toHaveLength(1)
  })
})

describe('the confirmation waits for the draft version', () => {
  it('holds «Подтвердить публикацию» with «Проверяю версию…» until the draft is read', async () => {
    let release: () => void = () => undefined
    const read = new Promise<void>(resolve => {
      release = resolve
    })
    stubServer(
      routes(() => PREVIEW_PENDING, {
        [`GET /api/drafts/${DRAFT_ID}`]: async () => {
          await read
          return { body: DRAFT_ASSIGNMENT }
        },
      }),
    )
    await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
    expect(await screen.findByText('Проверяю версию…')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    await act(async () => release())
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
    expect(screen.queryByText('Проверяю версию…')).toBeNull()
  })

  it('says the version could not be checked and offers a retry instead of a confirmation', async () => {
    let fails = true
    stubServer(
      routes(() => PREVIEW_PENDING, {
        [`GET /api/drafts/${DRAFT_ID}`]: () => (fails ? apiError(500, 'internal_error', 'Внутренняя ошибка сервера.') : { body: DRAFT_ASSIGNMENT }),
      }),
    )
    await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
    const user = userEvent.setup()
    expect(await screen.findByText('Не удалось проверить версию черновика')).toBeOnTheScreen()
    expect(screen.getByText('Внутренняя ошибка сервера.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    fails = false
    await user.press(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
  })

  it('tells the failed check to VoiceOver again when «Повторить» fails in the same words', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const spoken = 'Не удалось проверить версию черновика. Внутренняя ошибка сервера.'
    let reads = 0
    stubServer(
      routes(() => PREVIEW_PENDING, {
        [`GET /api/drafts/${DRAFT_ID}`]: () => {
          reads += 1
          return apiError(500, 'internal_error', 'Внутренняя ошибка сервера.')
        },
      }),
    )
    await renderRouter('./src/app', { initialUrl: `/drafts/preview/${PREVIEW_ID}` })
    expect(await screen.findByText('Не удалось проверить версию черновика')).toBeOnTheScreen()
    const retry = () => screen.getByRole('button', { name: 'Повторить' })
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(announce.mock.calls.filter(([message]) => message === spoken)).toHaveLength(1)

    const before = reads
    await userEvent.setup().press(retry())
    await waitFor(() => expect(reads).toBe(before + 1))
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(announce.mock.calls.filter(([message]) => message === spoken)).toHaveLength(2)
  })
})
