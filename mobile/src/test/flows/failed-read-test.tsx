// A read that failed with nothing to show stays failed while it is read again: on the return to
// the app, by «Повторить», after a turn. TanStack Query 5 puts such a read back to «loading» for
// every new attempt, so the error, and its line for VoiceOver, would vanish and come back each time.
// It is told to VoiceOver once, when it appears; on Android its live region tells it, and only that.
import { focusManager } from '@tanstack/react-query'
import { userEvent } from '@testing-library/react-native'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { AccessibilityInfo, Platform } from 'react-native'

import { TOKEN_KEY } from '@/session'
import { secureStoreMock } from '../secure-store'
import { apiError, LESSONS_TODAY, SIGNED_IN_ROUTES, stubServer, type StubResponse } from '../server'

const TITLE = 'Не удалось загрузить расписание'
const SENTENCE = 'Внутренняя ошибка сервера. Повторите запрос позже.'
const FAILED = apiError(500, 'internal_error', SENTENCE)
const SPOKEN = `${TITLE}. ${SENTENCE}`

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

afterEach(() => {
  focusManager.setFocused(undefined)
})

function held() {
  let release: () => void = () => undefined
  const promise = new Promise<void>(resolve => {
    release = resolve
  })
  return { promise, release }
}

/** The schedule's answers in order: the first fails at once, each later one waits for `next`. */
function scheduleServer(answers: (() => StubResponse)[]) {
  let reads = 0
  let next = held()
  stubServer({
    ...SIGNED_IN_ROUTES,
    'GET /api/schedule': async () => {
      reads += 1
      if (reads > 1) await next.promise
      return answers[Math.min(reads, answers.length) - 1]()
    },
  })
  return {
    reads: () => reads,
    release: async () => {
      const answer = next
      next = held()
      await act(async () => answer.release())
    },
  }
}

const retry = () => screen.getByRole('button', { name: 'Повторить' })

const told = (announce: jest.SpyInstance) => announce.mock.calls.map(([message]) => message as string)

async function comeBackToTheApp() {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

/** The read in flight is on the screen («Повторить» busy), and the error still stands beside it. */
async function expectTheErrorWhileItIsReadAgain() {
  await waitFor(() => expect(retry()).toBeBusy())
  expect(screen.getByText(TITLE)).toBeOnTheScreen()
  expect(screen.getByText(SENTENCE)).toBeOnTheScreen()
  expect(screen.queryByText('Загружаю расписание')).toBeNull()
}

describe('a failed read', () => {
  it('stays on the screen while the app reads it again on return, and after that read fails too', async () => {
    const server = scheduleServer([() => FAILED])
    await renderRouter('./src/app', { initialUrl: '/schedule' })
    expect(await screen.findByText(TITLE)).toBeOnTheScreen()

    await comeBackToTheApp()
    await waitFor(() => expect(server.reads()).toBe(2))
    await expectTheErrorWhileItIsReadAgain()

    await server.release()
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(screen.getByText(TITLE)).toBeOnTheScreen()
    expect(screen.getByText(SENTENCE)).toBeOnTheScreen()
  })

  it('stays while «Повторить» runs, and gives way to the lessons once a read succeeds', async () => {
    const server = scheduleServer([() => FAILED, () => ({ body: { lessons: LESSONS_TODAY } })])
    await renderRouter('./src/app', { initialUrl: '/schedule' })
    expect(await screen.findByText(TITLE)).toBeOnTheScreen()

    await userEvent.setup().press(retry())
    await waitFor(() => expect(server.reads()).toBe(2))
    await expectTheErrorWhileItIsReadAgain()

    await server.release()
    expect(await screen.findByTestId('lesson-lesson-1')).toBeOnTheScreen()
    expect(screen.queryByText(TITLE)).toBeNull()
  })
})

describe('a failed read is told to VoiceOver', () => {
  it('once, when it appears: not again while it is read again, nor when that read fails in the same words', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const server = scheduleServer([() => FAILED])
    await renderRouter('./src/app', { initialUrl: '/schedule' })
    expect(await screen.findByText(TITLE)).toBeOnTheScreen()
    expect(told(announce)).toEqual([SPOKEN])

    await comeBackToTheApp()
    await waitFor(() => expect(server.reads()).toBe(2))
    await expectTheErrorWhileItIsReadAgain()
    await server.release()
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(told(announce)).toEqual([SPOKEN])
  })

  it('again when the teacher\'s own «Повторить» fails in the same words, not while it runs; a later read she did not ask for is not told', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const server = scheduleServer([() => FAILED])
    await renderRouter('./src/app', { initialUrl: '/schedule' })
    expect(await screen.findByText(TITLE)).toBeOnTheScreen()
    expect(told(announce)).toEqual([SPOKEN])

    await userEvent.setup().press(retry())
    await waitFor(() => expect(server.reads()).toBe(2))
    await expectTheErrorWhileItIsReadAgain()
    expect(told(announce)).toEqual([SPOKEN])
    await server.release()
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(told(announce)).toEqual([SPOKEN, SPOKEN])

    await comeBackToTheApp()
    await waitFor(() => expect(server.reads()).toBe(3))
    await expectTheErrorWhileItIsReadAgain()
    await server.release()
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(told(announce)).toEqual([SPOKEN, SPOKEN])
  })

  it('on Android by the live region of the error alone, not a second time by an announcement', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      scheduleServer([() => FAILED])
      await renderRouter('./src/app', { initialUrl: '/schedule' })
      expect(await screen.findByText(TITLE)).toBeOnTheScreen()
      expect(screen.getByTestId('schedule-error').props.accessibilityLiveRegion).toBe('assertive')
      expect(announce).not.toHaveBeenCalled()
    } finally {
      os.restore()
    }
  })
})
