// Test doubles for native modules that have no JS implementation under Jest. Server responses are
// never mocked here: each test stubs `fetch` at the boundary (see src/test/server.ts). Also: each
// test's work ends before the next one starts, and a flow file loads the app before its tests.
import { focusManager } from '@tanstack/react-query'
import { createElement, type ComponentType } from 'react'
import type { ViewProps } from 'react-native'

import { forgetAllEdits } from './src/lib/unsavedEdits'
import { fileSystemMock } from './src/test/file-system'
import { secureStoreMock } from './src/test/secure-store'

// A test that runs out of time is reported, but Jest cannot stop its body: it goes on rendering and
// pressing, each step in its own act(), while the next test runs. React then sees overlapping act()
// scopes and holds the next test's renders behind the old one's, so every later test in the file
// fails too (CI, conversation-flow-test: one timeout, 28 more failures). So the body of each test
// is awaited before the next test starts, and a failure stays one failure. Declared before Testing
// Library's own cleanup, so it runs first, while the old tree is still mounted.
const realSetTimeout = globalThis.setTimeout
const running = new Set<Promise<unknown>>()
for (const name of ['it', 'test'] as const) {
  const original = globalThis[name]
  const tracked = (title: string, fn?: jest.ProvidesCallback, timeout?: number) =>
    original(
      title,
      // A test that takes a `done` callback is passed through: Jest reads that from `fn.length`.
      fn && fn.length === 0
        ? function (this: unknown) {
            const body = Promise.resolve((fn as () => unknown).call(this))
            running.add(body)
            void body.catch(() => undefined).finally(() => running.delete(body))
            return body
          }
        : fn,
      timeout,
    )
  globalThis[name] = Object.assign(tracked, original)
}

afterEach(async () => {
  // A body still running here has failed already (timed out); 10 s on the real clock is the most
  // it is given to end. Its own failures are not reported again.
  await Promise.race([Promise.allSettled([...running]), new Promise(resolve => realSetTimeout(resolve, 10_000))])
  // What a test leaves behind: the fake clock's pending timers (polls, retries, garbage collection
  // of the queries; `renderRouter` turns fake timers on), the composer's text and the edits kept
  // for the session, and a focus a test set by hand.
  jest.clearAllTimers()
  forgetAllEdits()
  focusManager.setFocused(undefined)
}, 15_000)

// The first test of a flow file would pay for loading the whole app: `renderRouter` requires every
// route file, and without a transform cache (a fresh CI runner) Babel and React Compiler compile
// each of them first. Measured cold: the first test took 2.1 s here (0.2 s warm), 10.9 s on
// efficiency cores only (`taskpolicy -b`), and more than the 5 s a test has on GitHub's runner. Each
// flow file pays it once, before its tests, under its own budget (60 s: four times the slowest load
// seen, about 14 s throttled; a hang still fails the file within a minute), and each test's 5 s are
// its own work. The routes are read through the same context `renderRouter('./src/app')` builds,
// and only in the hook: by then the test file has registered its own `jest.mock`s (a module loaded
// earlier would keep the real one) and has imported the testing library this reads.
if (expect.getState().testPath?.includes('/src/test/flows/')) {
  beforeAll(() => {
    const { getMockContext } = require('expo-router/testing-library') as typeof import('expo-router/testing-library')
    const app = getMockContext('./src/app')
    for (const route of app.keys()) app(route)
  }, 60_000)
}

jest.mock('expo-secure-store', () => require('./src/test/secure-store').secureStoreMock)

jest.mock('expo-file-system', () => require('./src/test/file-system').fileSystemMock)

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}))

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}))

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}))

jest.mock('react-native-keyboard-controller', () => require('react-native-keyboard-controller/jest'))

// The native tabs mount all four tabs at once. On the phone only the chosen tab's view is in the
// window (UIKit), so VoiceOver finds nothing of the other three; here every tab is a view of one
// tree. The tab screen is told it is not chosen by `pointerEvents="none"`, and is hidden as on the phone.
function mockHiddenUnlessChosen(Screen: ComponentType<ViewProps>) {
  return function TabsScreen(props: ViewProps) {
    return createElement(Screen, { ...props, 'aria-hidden': props.pointerEvents === 'none' })
  }
}

jest.mock('react-native-screens', () => {
  const actual = jest.requireActual<typeof import('react-native-screens')>('react-native-screens')
  return { ...actual, Tabs: { ...actual.Tabs, Screen: mockHiddenUnlessChosen(actual.Tabs.Screen as ComponentType<ViewProps>) } }
})

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}))

// Reanimated 4.7.1's own Jest mock (which expo-router's testing library loads) imports the real
// entry point, whose native initializer calls `setCSSEventHandler`, which the JS fallback of
// Reanimated throws on under Jest. Skipping that initializer lets the shipped mock load.
jest.mock('react-native-reanimated/src/initializers', () => ({ initializeReanimatedModule: () => undefined }))

afterEach(() => {
  jest.clearAllMocks()
  secureStoreMock.__reset()
  fileSystemMock.__reset()
})
