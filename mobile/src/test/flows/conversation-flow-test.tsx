// The conversation as the teacher drives it (docs/handoff/mobile-conversation.md): quick replies,
// the attached work, the chosen course, the composer's text through a 401 and a failed send, one
// message at a time per conversation, the refresh after a turn, switching conversations, and a
// failed background refresh that never replaces what is on the screen.
import { focusManager, QueryClient } from '@tanstack/react-query'
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native'
import * as Reanimated from 'react-native-reanimated'

import { chatKeys, refreshAfterTurn } from '@/api/queries'
import type { AgentReply } from '@/api/types'
import { attachWork, showThread } from '@/lib/chatDraft'
import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TEACHER_KEY, TOKEN_KEY } from '@/session'
import {
  CONVERSATIONS,
  MESSAGES_S2,
  REPLY_E3_CONFLICT,
  REPLY_S1,
  REPLY_S2_CLARIFY,
  REPLY_S10,
  SUBMISSION_UPLOADED,
} from '../chat-fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, HEALTH, LOGIN, MODEL_OFFLINE, SIGNED_IN_ROUTES, stubServer } from '../server'

type Routes = Parameters<typeof stubServer>[0]

const BUSY = 'Стенд сейчас занят другим запросом. Повторите через несколько секунд.'
const WORK = { ...SUBMISSION_UPLOADED, text: 'SELECT 1;', course_id: 'db' }

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
  forgetAllEdits()
})

/** Answers held back by a test; each is let go after the test, so no request outlives it. */
const holding: (() => void)[] = []

afterEach(async () => {
  await act(async () => holding.splice(0).forEach(release => release()))
})

function held() {
  let release: () => void = () => undefined
  const promise = new Promise<void>(resolve => {
    release = resolve
  })
  holding.push(() => release())
  return { promise, release: () => release() }
}

const chatBodies = (requests: { method: string; path: string; body: unknown }[]) =>
  requests.filter(r => r.method === 'POST' && r.path === '/api/chat').map(r => r.body as Record<string, unknown>)

async function type(text: string) {
  await act(async () => fireEvent.changeText(await screen.findByLabelText('Сообщение'), text))
}

async function pressSend() {
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Отправить' })))
}

const composerValue = () => screen.getByLabelText('Сообщение').props.value as string

/** The teacher leaves the app for a moment and comes back: every stale read is made again. */
async function comeBackToTheApp() {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

/**
 * The model's quota in the header, read again with the conversation's messages (on a return to the
 * app, after a turn): a mark on the screen that those messages' answer is on it too. Each read after
 * the first waits until `answeredAfter` lets it go, which the test does once the messages were
 * answered: the quota's answer comes after theirs, and TanStack tells the screen in that order, so
 * its new number on the screen means the messages' answer is there already.
 */
function quotaMark() {
  let reads = 0
  let next = held()
  const remaining = () => 100 - reads
  return {
    route: {
      'GET /api/model/usage': async () => {
        reads += 1
        if (reads > 1) await next.promise
        return { body: { ...MODEL_OFFLINE, configured: true, offline: false, remaining: remaining() } }
      },
    },
    answeredAfter: async () => {
      const answer = next
      next = held()
      await act(async () => answer.release())
      expect(await screen.findByText(new RegExp(`осталось: ${remaining()}$`))).toBeOnTheScreen()
    },
  }
}

function chatServer(routes: Routes) {
  return stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/conversations': { body: CONVERSATIONS }, ...routes })
}

describe('quick replies', () => {
  it('E3: «Первое» and «Второе» send exactly their text and leave the composer and the attached work alone', async () => {
    const { requests } = chatServer({
      'POST /api/chat': ({ body }) => ({ body: (body as { text: string }).text === 'Второе' ? { ...REPLY_S1, conversation_id: REPLY_E3_CONFLICT.conversation_id } : REPLY_E3_CONFLICT }),
      [`GET /api/conversations/${REPLY_E3_CONFLICT.conversation_id}/messages`]: { body: { messages: [] } },
      [`GET /api/submissions/${WORK.id}`]: { body: WORK },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('В каком формате сдавать практику 4 по базам данных?')
    await pressSend()
    expect(await screen.findByRole('button', { name: 'Первое' })).toBeOnTheScreen()
    await type('черновик ответа')
    await act(async () => attachWork({ id: WORK.id, name: WORK.name }))
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Второе' })))

    await waitFor(() => expect(chatBodies(requests)).toHaveLength(2))
    expect(chatBodies(requests)[1]).toEqual({ conversation_id: REPLY_E3_CONFLICT.conversation_id, text: 'Второе', presentation_template: 'sage' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Первое' })).toBeNull())
    expect(composerValue()).toBe('черновик ответа')
    expect(screen.getByText(`Прикреплена работа «${WORK.name}»`)).toBeOnTheScreen()
  })

  it('wrapped quick replies sit far enough apart that a tap between rows reaches neither', async () => {
    chatServer({
      'POST /api/chat': { body: REPLY_S2_CLARIFY },
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что сдавать по JOIN?')
    await pressSend()
    const reply = await screen.findByRole('button', { name: 'Анализ данных' })
    const slop = reply.props.hitSlop as { top: number; bottom: number }
    expect(slop.top).toBeGreaterThan(0)
    const { rowGap } = StyleSheet.flatten(screen.getByTestId('quick-replies').props.style)
    expect(rowGap).toBeGreaterThanOrEqual(slop.top + slop.bottom)
  })

  it('S2: the course clarification offers the courses it names; a button sends the title', async () => {
    const { requests } = chatServer({
      'POST /api/chat': { body: REPLY_S2_CLARIFY },
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что сдавать по JOIN?')
    await pressSend()
    await act(async () => fireEvent.press(await screen.findByRole('button', { name: 'Анализ данных' })))
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(2))
    expect(chatBodies(requests)[1]).toEqual({ conversation_id: REPLY_S2_CLARIFY.conversation_id, text: 'Анализ данных', presentation_template: 'sage' })
  })

  it('a stored conversation that ends with the course question offers no buttons: that question needs the trace', async () => {
    showThread(REPLY_S2_CLARIFY.conversation_id)
    chatServer({ [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: { body: { messages: MESSAGES_S2.messages.slice(0, 2) } } })
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText('Что сдавать по JOIN?')
    // The history keeps the text only: the format question is told by its words; the course one needs the trace.
    expect(screen.queryByRole('button', { name: 'Анализ данных' })).toBeNull()
  })

  it('a stored conversation that ends with the format question offers «Первое» and «Второе», told by its words', async () => {
    const id = REPLY_E3_CONFLICT.conversation_id
    const QUESTION = 'В каком формате сдавать практику 4 по базам данных?'
    showThread(id)
    const { requests } = chatServer({
      [`GET /api/conversations/${id}/messages`]: {
        body: {
          messages: [
            { role: 'user', content: QUESTION, created_at: '2026-12-02T08:00:00+09:00' },
            { role: 'assistant', content: REPLY_E3_CONFLICT.text, created_at: '2026-12-02T08:00:00+09:00' },
          ],
        },
      },
      'POST /api/chat': { body: { ...REPLY_S1, conversation_id: id } },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText(QUESTION)
    expect(screen.getByRole('button', { name: 'Первое' })).toBeOnTheScreen()
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Второе' })))
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(1))
    expect(chatBodies(requests)[0]).toEqual({ conversation_id: id, text: 'Второе', presentation_template: 'sage' })
  })
})

describe('the attached work', () => {
  it('goes as submission_id with the message it was attached to, and only with it', async () => {
    const { requests } = chatServer({
      [`GET /api/submissions/${WORK.id}`]: { body: WORK },
      'POST /api/chat': ({ body }) => ({ body: (body as { submission_id?: string }).submission_id ? REPLY_S10 : { ...REPLY_S1, conversation_id: REPLY_S10.conversation_id } }),
      [`GET /api/conversations/${REPLY_S10.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    expect(await screen.findByText(`Прикреплена работа «${WORK.name}»`)).toBeOnTheScreen()
    await type('Проверь работу по практике 4 для ИС-21')
    await pressSend()
    await screen.findByTestId('review-card')
    expect(chatBodies(requests)[0]).toEqual({ text: 'Проверь работу по практике 4 для ИС-21', presentation_template: 'sage', submission_id: WORK.id })
    // The sent message shows the work it carried; the composer no longer holds it.
    expect(screen.getByLabelText(`Прикреплённая работа: ${WORK.name}`)).toBeOnTheScreen()
    expect(screen.queryByText(`Прикреплена работа «${WORK.name}»`)).toBeNull()
    expect(screen).toHaveSearchParams({ submissionId: '' })

    await type('Спасибо')
    await pressSend()
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(2))
    expect(chatBodies(requests)[1]).toEqual({ conversation_id: REPLY_S10.conversation_id, text: 'Спасибо', presentation_template: 'sage' })
  })

  it('«Убрать работу» takes it off the next message', async () => {
    const { requests } = chatServer({
      [`GET /api/submissions/${WORK.id}`]: { body: WORK },
      'POST /api/chat': { body: REPLY_S1 },
      [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    await act(async () => fireEvent.press(await screen.findByRole('button', { name: 'Убрать работу' })))
    await type('Что у меня сегодня?')
    await pressSend()
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(1))
    expect(chatBodies(requests)[0]).not.toHaveProperty('submission_id')
  })

  it('«Проверить по критериям» is not live while the conversation loads, nor once it failed to load', async () => {
    showThread('cnv_gone')
    const messages = held()
    const { requests } = chatServer({
      [`GET /api/submissions/${WORK.id}`]: { body: WORK },
      'GET /api/conversations/cnv_gone/messages': async () => {
        await messages.promise
        return apiError(404, 'conversation_not_found', 'Разговор не найден.')
      },
    })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    expect(await screen.findByText(`Прикреплена работа «${WORK.name}»`)).toBeOnTheScreen()
    expect(screen.getByText('Загружаю разговор')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Проверить по критериям' })).toBeDisabled()
    await act(async () => messages.release())
    expect(await screen.findByText('Возможно, стенд сбросили. Начните новый разговор.')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Проверить по критериям' })).toBeDisabled()
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Проверить по критериям' })))
    expect(chatBodies(requests)).toEqual([])
  })

  it('is never named by its id: a neutral line while it is read, then its name', async () => {
    const work = held()
    chatServer({
      [`GET /api/submissions/${WORK.id}`]: async () => {
        await work.promise
        return { body: WORK }
      },
    })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    expect(await screen.findByText('Прикреплена работа')).toBeOnTheScreen()
    expect(screen.queryByText(new RegExp(WORK.id))).toBeNull()
    await act(async () => work.release())
    expect(await screen.findByText(`Прикреплена работа «${WORK.name}»`)).toBeOnTheScreen()
  })

  it('a work that cannot be read says so instead of its name, and its id never shows', async () => {
    chatServer({ [`GET /api/submissions/${WORK.id}`]: apiError(404, 'submission_not_found', 'Работа не найдена.') })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    expect(await screen.findByText('Работа недоступна')).toBeOnTheScreen()
    expect(screen.getByText('Прикреплена работа')).toBeOnTheScreen()
    expect(screen.queryByText(new RegExp(WORK.id))).toBeNull()
  })

  it('a work that cannot be read is told to VoiceOver when the line appears, not only shown', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const work = held()
    chatServer({
      [`GET /api/submissions/${WORK.id}`]: async () => {
        await work.promise
        return apiError(404, 'submission_not_found', 'Работа не найдена.')
      },
    })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    expect(await screen.findByText('Прикреплена работа')).toBeOnTheScreen()
    // While the work is read nothing is said about it.
    expect(announce.mock.calls.filter(([message]) => message === 'Работа недоступна')).toHaveLength(0)
    await act(async () => work.release())
    expect(await screen.findByRole('alert', { name: 'Работа недоступна' })).toBeOnTheScreen()
    expect(announce.mock.calls.filter(([message]) => message === 'Работа недоступна')).toHaveLength(1)
  })

  it('a work that cannot be read stays «недоступна» while the app reads it again on return, and is told once', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    let reads = 0
    let standMinute = 0
    const reread = held()
    chatServer({
      // The stand's clock moves a minute per read, so the header shows when a return's reads are on
      // the screen: the work is read again on the same return.
      'GET /api/health': () => ({ body: { ...HEALTH, now: `2026-12-02T08:0${standMinute++}:00+09:00` } }),
      [`GET /api/submissions/${WORK.id}`]: async () => {
        reads += 1
        if (reads === 2) await reread.promise
        return apiError(404, 'submission_not_found', 'Работа не найдена.')
      },
    })
    await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
    expect(await screen.findByText('Работа недоступна')).toBeOnTheScreen()
    await screen.findByText(/08:00/)

    await comeBackToTheApp()
    await screen.findByText(/08:01/)
    expect(reads).toBe(2)
    // The work is being read again, and the line does not blink away meanwhile.
    expect(screen.getByText('Работа недоступна')).toBeOnTheScreen()

    await act(async () => reread.release())
    await comeBackToTheApp()
    await screen.findByText(/08:02/)
    expect(reads).toBe(3)
    expect(screen.getByText('Работа недоступна')).toBeOnTheScreen()
    expect(announce.mock.calls.filter(([message]) => message === 'Работа недоступна')).toHaveLength(1)
    focusManager.setFocused(undefined)
  })

  it('on Android a work that cannot be read is told by the line\'s live region alone, not a second time', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      chatServer({ [`GET /api/submissions/${WORK.id}`]: apiError(404, 'submission_not_found', 'Работа не найдена.') })
      await renderRouter('./src/app', { initialUrl: `/?submissionId=${WORK.id}` })
      expect((await screen.findByText('Работа недоступна')).props.accessibilityLiveRegion).toBe('polite')
      expect(announce).not.toHaveBeenCalled()
    } finally {
      os.restore()
    }
  })
})

describe('the chosen course', () => {
  it('goes as course_id; a refusal of the course resets the choice and says so', async () => {
    const { requests } = chatServer({
      'POST /api/chat': ({ body }) =>
        (body as { course_id?: string }).course_id ? apiError(403, 'course_forbidden', 'Этот курс вам недоступен.') : { body: REPLY_S1 },
      [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Дополнительные действия' }))
    await user.press(screen.getByRole('button', { name: 'Курс: Базы данных' }))
    await user.press(screen.getByRole('button', { name: 'Закрыть действия' }))
    expect(screen.getByTestId('composer-choices')).toHaveTextContent('Курс: Базы данных')
    await type('Что сдавать?')
    await pressSend()
    expect(await screen.findByText('Ответ не получен. Этот курс вам недоступен. Выбор курса сброшен. Текст сообщения остался в поле ввода.')).toBeOnTheScreen()
    expect(chatBodies(requests)[0]).toEqual({ text: 'Что сдавать?', presentation_template: 'sage', course_id: 'db' })
    expect(screen.queryByTestId('composer-choices')).toBeNull()
    await pressSend()
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(2))
    expect(chatBodies(requests)[1]).toEqual({ text: 'Что сдавать?', presentation_template: 'sage' })
  })

  it('the slide template chosen goes with the message', async () => {
    const { requests } = chatServer({ 'POST /api/chat': { body: REPLY_S1 }, [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } } })
    await renderRouter('./src/app', { initialUrl: '/' })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Дополнительные действия' }))
    await user.press(screen.getByRole('button', { name: 'Шаблон слайдов: Тёмный' }))
    await type('Сделай слайды по JOIN для ИС-21')
    await pressSend()
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(1))
    expect(chatBodies(requests)[0]).toEqual({ text: 'Сделай слайды по JOIN для ИС-21', presentation_template: 'midnight' })
  })
})

describe('the composer\'s text', () => {
  it('grows with the system text size only as far as any other field (×2), so the placeholder still fits', async () => {
    chatServer({})
    await renderRouter('./src/app', { initialUrl: '/' })
    expect((await screen.findByLabelText('Сообщение')).props.maxFontSizeMultiplier).toBe(2)
  })

  it('stays after a failed send, with the reason; a busy stand is said in its own sentence and not retried', async () => {
    const { requests } = chatServer({ 'POST /api/chat': apiError(503, 'database_busy', BUSY) })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    expect(await screen.findByText(`Ответ не получен. ${BUSY} Текст сообщения остался в поле ввода.`)).toBeOnTheScreen()
    expect(composerValue()).toBe('Что у меня сегодня?')
    await act(async () => undefined)
    expect(chatBodies(requests)).toHaveLength(1)
  })

  it('a failed send is told to VoiceOver once, when its line appears; typing on does not tell it again', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    chatServer({ 'POST /api/chat': apiError(503, 'database_busy', BUSY) })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    const failure = `Ответ не получен. ${BUSY} Текст сообщения остался в поле ввода.`
    expect(await screen.findByText(failure)).toBeOnTheScreen()
    expect(announce.mock.calls.filter(([message]) => message === failure)).toHaveLength(1)
    await type('Что у меня завтра?')
    expect(composerValue()).toBe('Что у меня завтра?')
    expect(announce.mock.calls.filter(([message]) => message === failure)).toHaveLength(1)
  })

  it('a second send that fails in the same words is told to VoiceOver again', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    chatServer({ 'POST /api/chat': apiError(503, 'database_busy', BUSY) })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    const failure = `Ответ не получен. ${BUSY} Текст сообщения остался в поле ввода.`
    expect(await screen.findByText(failure)).toBeOnTheScreen()
    expect(announce.mock.calls.filter(([message]) => message === failure)).toHaveLength(1)
    await pressSend()
    await waitFor(() => expect(announce.mock.calls.filter(([message]) => message === failure)).toHaveLength(2))
    expect(screen.getByText(failure)).toBeOnTheScreen()
  })

  it('a failed quick reply says it can be chosen again', async () => {
    chatServer({ 'POST /api/chat': apiError(500, 'internal', 'Сервер не ответил.') })
    await renderRouter('./src/app', { initialUrl: '/' })
    await act(async () => fireEvent.press(await screen.findByRole('button', { name: /Что у меня сегодня\?/ })))
    expect(await screen.findByText('Ответ не получен. Сервер не ответил. Можно выбрать ответ ещё раз.')).toBeOnTheScreen()
  })

  it('survives a 401 during the turn: after signing in again it is back in the composer', async () => {
    secureStoreMock.__seed(TEACHER_KEY, JSON.stringify(LOGIN.teacher))
    chatServer({
      'POST /api/chat': apiError(401, 'unauthorized', 'Требуется вход: токен отсутствует или недействителен.'),
      'POST /api/auth/demo-login': { body: LOGIN },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('План занятия по JOIN')
    await pressSend()
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Войти' }))
    await waitFor(() => expect(composerValue()).toBe('План занятия по JOIN'))
  })

  it('typed into a new conversation while its first reply runs, it stays in the conversation that opens', async () => {
    const reply = held()
    chatServer({
      'POST /api/chat': async () => {
        await reply.promise
        return { body: REPLY_S1 }
      },
      [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    await screen.findByText('Составляю ответ…')
    // While the assistant composes, the teacher types the next question.
    await type('А завтра?')
    await act(async () => reply.release())
    await screen.findByTestId('reply-text')
    expect(composerValue()).toBe('А завтра?')
  })

  it('is cleared after a reply to it, and kept per conversation', async () => {
    chatServer({
      'POST /api/chat': { body: REPLY_S1 },
      [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } },
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: { body: MESSAGES_S2 },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    await screen.findByTestId('reply-text')
    expect(composerValue()).toBe('')
    await type('ещё вопрос')
    const user = userEvent.setup()
    await user.press(screen.getByRole('button', { name: 'Разговоры' }))
    await user.press(await screen.findByText('Что сдавать по JOIN?'))
    await screen.findByText('Анализ данных')
    expect(composerValue()).toBe('')
    await user.press(screen.getByRole('button', { name: 'Разговоры' }))
    await user.press(await screen.findByText('Что у меня сегодня?'))
    await waitFor(() => expect(composerValue()).toBe('ещё вопрос'))
  })
})

describe('one message at a time', () => {
  it('two taps in one frame send once, and «Составляю ответ…» stands until the reply', async () => {
    const reply = held()
    const { requests } = chatServer({
      'POST /api/chat': async () => {
        await reply.promise
        return { body: REPLY_S1 }
      },
      [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    const send = screen.getByRole('button', { name: 'Отправить' })
    await act(async () => {
      fireEvent.press(send)
      fireEvent.press(send)
    })
    expect(await screen.findByText('Составляю ответ…')).toBeOnTheScreen()
    expect(chatBodies(requests)).toHaveLength(1)
    await act(async () => reply.release())
    await screen.findByTestId('reply-text')
    expect(screen.queryByText('Составляю ответ…')).toBeNull()
  })

  it('another conversation can send while one waits, and a late reply does not bring the teacher back', async () => {
    const first = held()
    const { requests } = chatServer({
      'POST /api/chat': async ({ body }) => {
        if ((body as { conversation_id?: string }).conversation_id) return { body: { ...REPLY_S2_CLARIFY, text: 'Ответ во втором разговоре.' } }
        await first.promise
        return { body: REPLY_S1 }
      },
      [`GET /api/conversations/${REPLY_S1.conversation_id}/messages`]: { body: { messages: [] } },
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: { body: MESSAGES_S2 },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    await screen.findByText('Составляю ответ…')
    const user = userEvent.setup()
    await user.press(screen.getByRole('button', { name: 'Разговоры' }))
    await user.press(await screen.findByText('Что сдавать по JOIN?'))
    await screen.findByText('Анализ данных')
    expect(screen.queryByText('Составляю ответ…')).toBeNull()
    await type('И по базам данных?')
    await pressSend()
    expect(await screen.findByText('Ответ во втором разговоре.')).toBeOnTheScreen()
    await act(async () => first.release())
    await waitFor(() => expect(chatBodies(requests)).toHaveLength(2))
    // Still in the second conversation.
    expect(screen.getByText('Ответ во втором разговоре.')).toBeOnTheScreen()
    expect(screen.queryByText(REPLY_S1.text.split('\n')[0])).toBeNull()
  })
})

describe('after a turn', () => {
  it('everything the turn may have changed is read again', async () => {
    const client = new QueryClient()
    const keys = [chatKeys.list, chatKeys.messages('cnv_1'), ['drafts', 'list', null], ['previews', 'prv_1'], ['publications'], ['audit'], ['files'], ['model', 'usage']]
    for (const key of keys) client.setQueryData(key, {})
    refreshAfterTurn(client, 'cnv_1')
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it('the stored messages are read again, and a failed read leaves the conversation on the screen', async () => {
    let reads = 0
    showThread(REPLY_S2_CLARIFY.conversation_id)
    chatServer({
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: () => {
        reads += 1
        return reads === 1 ? { body: MESSAGES_S2 } : apiError(500, 'internal', 'Сервер не ответил.')
      },
      'POST /api/chat': { body: { ...REPLY_S2_CLARIFY, text: 'Ответ на третий вопрос.' } as AgentReply },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText('Анализ данных')
    await type('А по базам данных?')
    await pressSend()
    expect(await screen.findByText('Ответ на третий вопрос.')).toBeOnTheScreen()
    await waitFor(() => expect(reads).toBeGreaterThan(1))
    expect(await screen.findByText('Разговор не обновился: Сервер не ответил.')).toBeOnTheScreen()
    expect(screen.getByText('Анализ данных')).toBeOnTheScreen()
    expect(screen.getByText('Ответ на третий вопрос.')).toBeOnTheScreen()
  })

  it('a refresh that fails again by the teacher\'s «Повторить», in the same words, is told again; one on the return to the app is not', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const failure = 'Разговор не обновился: Сервер не ответил.'
    const toldFailure = () => announce.mock.calls.filter(([message]) => message === failure)
    let reads = 0
    // Once set, the next reads wait for it: each one is seen in flight, then answered.
    let gate: ReturnType<typeof held> | null = null
    showThread(REPLY_S2_CLARIFY.conversation_id)
    chatServer({
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: async () => {
        reads += 1
        if (reads === 1) return { body: MESSAGES_S2 }
        if (gate) await gate.promise
        return apiError(500, 'internal', 'Сервер не ответил.')
      },
      'POST /api/chat': { body: { ...REPLY_S2_CLARIFY, text: 'Ответ на третий вопрос.' } as AgentReply },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText('Анализ данных')
    await type('А по базам данных?')
    await pressSend()
    expect(await screen.findByText(failure)).toBeOnTheScreen()
    const retry = () => screen.getByRole('button', { name: 'Повторить' })
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(toldFailure()).toHaveLength(1)

    /** Waits for the read in flight beside the kept line, then lets it fail in the same words. */
    const failAgain = async (start: () => Promise<void>) => {
      const answer = held()
      gate = answer
      const before = reads
      await start()
      await waitFor(() => expect(reads).toBe(before + 1))
      await waitFor(() => expect(retry()).toBeBusy())
      expect(screen.getByText(failure)).toBeOnTheScreen()
      await act(async () => answer.release())
      await waitFor(() => expect(retry()).not.toBeBusy())
    }

    await failAgain(() => userEvent.setup().press(retry()))
    expect(toldFailure()).toHaveLength(2)

    await failAgain(comeBackToTheApp)
    expect(toldFailure()).toHaveLength(2)
    expect(screen.getByText(failure)).toBeOnTheScreen()
  })

  it('the question shows once while the reply is awaited and once after it, though the history was read again meanwhile', async () => {
    const QUESTION = 'А по базам данных?'
    const at = '2026-12-02T08:00:00+09:00'
    const before = MESSAGES_S2.messages.slice(0, 2)
    let stored = before
    let reads = 0
    const reply = held()
    const quota = quotaMark()
    showThread(REPLY_S2_CLARIFY.conversation_id)
    chatServer({
      ...quota.route,
      [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: () => {
        reads += 1
        return { body: { messages: stored } }
      },
      'POST /api/chat': async () => {
        // As the server does: the question is stored when the turn starts, the reply when it ends.
        stored = [...before, { role: 'user', content: QUESTION, created_at: at }]
        await reply.promise
        stored = [...stored, { role: 'assistant', content: 'Ответ.', created_at: at }]
        return { body: { ...REPLY_S2_CLARIFY, text: 'Ответ.' } as AgentReply }
      },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText('Что сдавать по JOIN?')
    await type(QUESTION)
    await pressSend()
    await screen.findByText('Составляю ответ…')
    // The teacher leaves the app for a moment while the assistant composes, and comes back.
    const readsBefore = reads
    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => expect(reads).toBeGreaterThan(readsBefore))
    await quota.answeredAfter()
    expect(screen.getAllByText(QUESTION)).toHaveLength(1)
    await act(async () => reply.release())
    await waitFor(() => expect(screen.getAllByText('Ответ.')).toHaveLength(1))
    await waitFor(() => expect(reads).toBeGreaterThan(readsBefore + 1))
    await quota.answeredAfter()
    expect(screen.getAllByText(QUESTION)).toHaveLength(1)
    expect(screen.getAllByText('Ответ.')).toHaveLength(1)
    focusManager.setFocused(undefined)
  })
})

describe('conversations', () => {
  it('lists the earlier conversations with their date and size, and opens one with its stored messages', async () => {
    chatServer({ [`GET /api/conversations/${REPLY_S2_CLARIFY.conversation_id}/messages`]: { body: MESSAGES_S2 } })
    await renderRouter('./src/app', { initialUrl: '/' })
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Разговоры' }))
    expect(await screen.findByText('Подготовь план занятия и задание по JOIN для ИС-21')).toBeOnTheScreen()
    expect(screen.getByText('2 декабря, 08:00, 18 сообщений', { exact: false })).toBeOnTheScreen()
    await user.press(screen.getByText('Что сдавать по JOIN?'))
    // Text only, exactly as stored: the server's own sentence included.
    expect(await screen.findByText('Анализ данных')).toBeOnTheScreen()
    expect(screen.getAllByTestId('reply-text')[0]).toHaveTextContent(MESSAGES_S2.messages[1].content.split('\n')[0], { exact: false })
    expect(screen.queryByTestId('offline-chip')).toBeNull()
  })

  it('a conversation the stand no longer has says so and offers a new one', async () => {
    showThread('cnv_gone')
    chatServer({ 'GET /api/conversations/cnv_gone/messages': apiError(404, 'conversation_not_found', 'Разговор не найден.') })
    await renderRouter('./src/app', { initialUrl: '/' })
    expect(await screen.findByText('Возможно, стенд сбросили. Начните новый разговор.')).toBeOnTheScreen()
    const user = userEvent.setup()
    await user.press(screen.getAllByRole('button', { name: 'Новый разговор' }).at(-1)!)
    expect(await screen.findByText('Чем помочь?')).toBeOnTheScreen()
  })
})

describe('motion', () => {
  async function thinking() {
    const reply = held()
    chatServer({
      'POST /api/chat': async () => {
        await reply.promise
        return { body: REPLY_S1 }
      },
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    await type('Что у меня сегодня?')
    await pressSend()
    await screen.findByText('Составляю ответ…')
    await act(async () => fireEvent(screen.getByTestId('thinking-words'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 160, height: 20 } } }))
    return reply
  }

  it('the words of the thinking state shimmer while the request runs', async () => {
    const reply = await thinking()
    expect(screen.getByTestId('shimmer')).toBeOnTheScreen()
    expect(screen.getByTestId('orb-thinking', { includeHiddenElements: true })).toBeOnTheScreen()
    await act(async () => reply.release())
  })

  it('with Reduce Motion nothing sweeps', async () => {
    const reduced = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true)
    const reply = await thinking()
    expect(screen.queryByTestId('shimmer')).toBeNull()
    expect(screen.getByText('Составляю ответ…')).toBeOnTheScreen()
    await act(async () => reply.release())
    reduced.mockRestore()
  })
})
