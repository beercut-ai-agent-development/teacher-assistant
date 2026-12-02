// The draft editor pins the version it opened: a change made elsewhere (the chat can make one)
// is never overwritten, and the dirty check compares instants, not the deadline's string form.
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { AccessibilityInfo } from 'react-native'

import { DEADLINE_FORMAT_MESSAGE } from '@/lib/deadline'
import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TOKEN_KEY } from '@/session'
import { palettes } from '@/theme'
import { DRAFT_ASSIGNMENT, DRAFT_VERSIONS } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

const DRAFT_ID = DRAFT_ASSIGNMENT.id

/** The system's scheme, which turns dark while the editor is open (at sunset, or from Control Centre). */
const mockScheme = { value: 'light' as 'light' | 'dark', listeners: new Set<() => void>() }

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react')
  const subscribe = (listener: () => void) => {
    mockScheme.listeners.add(listener)
    return () => mockScheme.listeners.delete(listener)
  }
  // As in root-background-test: named so, React Compiler would compile it inside this factory.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return { __esModule: true, default: () => useSyncExternalStore(subscribe, () => mockScheme.value) }
})

beforeEach(() => {
  mockScheme.value = 'light'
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

  describe('tells VoiceOver its error lines once, when they appear', () => {
    const told = (announce: jest.SpyInstance, message: string) => announce.mock.calls.filter(([said]) => said === message)

    beforeEach(() => {
      forgetAllEdits()
      stubServer({
        ...SIGNED_IN_ROUTES,
        [`GET /api/drafts/${DRAFT_ID}`]: { body: DRAFT_ASSIGNMENT },
        [`GET /api/drafts/${DRAFT_ID}/versions`]: { body: DRAFT_VERSIONS },
        [`PATCH /api/drafts/${DRAFT_ID}`]: apiError(500, 'internal_error', 'Внутренняя ошибка сервера. Повторите запрос позже.'),
      })
    })

    it('a field\'s error, with the field\'s name; typing on does not tell it again', async () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
      const user = userEvent.setup()
      await user.press(await screen.findByRole('button', { name: 'Изменить' }))
      await user.clear(screen.getByLabelText('Срок сдачи'))
      await user.type(screen.getByLabelText('Срок сдачи'), 'в пятницу')
      await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])

      expect(await screen.findByText(DEADLINE_FORMAT_MESSAGE)).toBeOnTheScreen()
      expect(told(announce, `Срок сдачи: ${DEADLINE_FORMAT_MESSAGE}`)).toHaveLength(1)
      // She corrects the deadline in the field that shows the error: it is drawn again on each key.
      await user.type(screen.getByLabelText('Срок сдачи'), ' 18:00')
      expect(screen.getByLabelText('Срок сдачи').props.value).toBe('в пятницу 18:00')
      expect(screen.getByText(DEADLINE_FORMAT_MESSAGE)).toBeOnTheScreen()
      expect(told(announce, `Срок сдачи: ${DEADLINE_FORMAT_MESSAGE}`)).toHaveLength(1)
    })

    it('a field\'s error again when a second «Сохранить» meets it in the same words', async () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
      const user = userEvent.setup()
      await user.press(await screen.findByRole('button', { name: 'Изменить' }))
      await user.clear(screen.getByLabelText('Срок сдачи'))
      await user.type(screen.getByLabelText('Срок сдачи'), 'в пятницу')
      await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
      expect(await screen.findByText(DEADLINE_FORMAT_MESSAGE)).toBeOnTheScreen()
      expect(told(announce, `Срок сдачи: ${DEADLINE_FORMAT_MESSAGE}`)).toHaveLength(1)

      await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
      expect(told(announce, `Срок сдачи: ${DEADLINE_FORMAT_MESSAGE}`)).toHaveLength(2)
    })

    it('a failed save again when a second «Сохранить» fails in the same words', async () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
      const user = userEvent.setup()
      await user.press(await screen.findByRole('button', { name: 'Изменить' }))
      await user.type(screen.getByLabelText('Заголовок'), ' — к среде')
      await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
      expect(await screen.findByText('Не сохранено')).toBeOnTheScreen()
      expect(told(announce, 'Не сохранено. Внутренняя ошибка сервера. Повторите запрос позже.')).toHaveLength(1)

      await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
      await waitFor(() => expect(told(announce, 'Не сохранено. Внутренняя ошибка сервера. Повторите запрос позже.')).toHaveLength(2))
      expect(screen.getByText('Не сохранено')).toBeOnTheScreen()
    })

    it('a failed save: «Не сохранено» and the server\'s sentence', async () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      await renderRouter('./src/app', { initialUrl: `/drafts/${DRAFT_ID}` })
      const user = userEvent.setup()
      await user.press(await screen.findByRole('button', { name: 'Изменить' }))
      await user.type(screen.getByLabelText('Заголовок'), ' — к среде')
      await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])

      expect(await screen.findByText('Не сохранено')).toBeOnTheScreen()
      expect(told(announce, 'Не сохранено. Внутренняя ошибка сервера. Повторите запрос позже.')).toHaveLength(1)
      await user.type(screen.getByLabelText('Заголовок'), '!')
      expect(screen.getByLabelText('Заголовок').props.value).toContain('к среде!')
      // Typing leaves the notice as it was; the system turning dark draws it again, in its dark colours.
      await act(async () => {
        mockScheme.value = 'dark'
        mockScheme.listeners.forEach(listener => listener())
      })
      expect(screen.getByText('Не сохранено').parent).toHaveStyle({ backgroundColor: palettes.dark.redPenWash })
      expect(told(announce, 'Не сохранено. Внутренняя ошибка сервера. Повторите запрос позже.')).toHaveLength(1)
    })
  })
})
