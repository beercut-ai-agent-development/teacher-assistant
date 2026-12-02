// What shows between the splash and the first screen is the root view behind the screens. With no
// colour of its own iOS paints it black in dark mode, for a few frames after the splash. So the app
// sets it to the paper of the scheme and lets the splash go only once that is done, signed in or not;
// a change of the scheme sets it again, and a call that fails still lets the splash go.
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import * as SystemUI from 'expo-system-ui'

import { TOKEN_KEY } from '@/session'
import { palettes } from '@/theme'
import { secureStoreMock } from '../secure-store'
import { SIGNED_IN_ROUTES, stubServer } from '../server'

const mockEvents: string[] = []
let mockLetBackgroundGo: () => void = () => undefined

/** The system's scheme, which a test can change while the app runs (as Settings or Control Centre do). */
const mockScheme = {
  value: 'light' as 'light' | 'dark',
  listeners: new Set<() => void>(),
  set(next: 'light' | 'dark') {
    mockScheme.value = next
    mockScheme.listeners.forEach(listener => listener())
  },
}

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react')
  const subscribe = (listener: () => void) => {
    mockScheme.listeners.add(listener)
    return () => mockScheme.listeners.delete(listener)
  }
  // Called only as React Native's own `useColorScheme` is, by the theme; named so, React Compiler
  // would compile it inside this factory, which may not reach outside itself.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return { __esModule: true, default: () => useSyncExternalStore(subscribe, () => mockScheme.value) }
})

jest.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: jest.fn(async (color: string) => {
    mockEvents.push(`background ${color}`)
    await new Promise<void>(resolve => {
      mockLetBackgroundGo = resolve
    })
    mockEvents.push('background set')
  }),
}))

// expo-router's `SplashScreen.hide` calls this module's `hide`; there is no native splash under Jest.
jest.mock('expo-router/build/utils/splash', () => ({
  ...jest.requireActual('expo-router/build/utils/splash'),
  hide: jest.fn(() => {
    mockEvents.push('splash hidden')
  }),
}))

beforeEach(() => {
  mockEvents.length = 0
})

/** The first screen is there and the token was read, yet the splash waits for the root view's colour. */
async function expectTheSplashToWaitForThe(paper: string) {
  expect(mockEvents).toEqual([`background ${paper}`])
  await act(async () => mockLetBackgroundGo())
  await waitFor(() => expect(mockEvents).toEqual([`background ${paper}`, 'background set', 'splash hidden']))
}

describe.each([
  ['light', palettes.light.paper],
  ['dark', palettes.dark.paper],
] as const)('a cold start in %s mode', (scheme, paper) => {
  beforeEach(() => {
    mockScheme.value = scheme
  })

  it(`signed in: the root view is the ${scheme} paper before the splash goes`, async () => {
    secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/conversations': { body: { conversations: [] } } })
    await renderRouter('./src/app', { initialUrl: '/' })
    expect(await screen.findByLabelText('Сообщение')).toBeOnTheScreen()
    await expectTheSplashToWaitForThe(paper)
  })

  it(`signed out: the sign-in screen comes after the ${scheme} paper too`, async () => {
    stubServer(SIGNED_IN_ROUTES)
    await renderRouter('./src/app', { initialUrl: '/' })
    expect(await screen.findByRole('button', { name: 'Войти' })).toBeOnTheScreen()
    await expectTheSplashToWaitForThe(paper)
  })
})

describe('after a cold start in light mode', () => {
  const LIGHT = palettes.light.paper
  const DARK = palettes.dark.paper

  beforeEach(() => {
    mockScheme.value = 'light'
    stubServer(SIGNED_IN_ROUTES)
  })

  it('a change to dark mode sets the root view to the dark paper, and the splash is not hidden twice', async () => {
    await renderRouter('./src/app', { initialUrl: '/' })
    expect(await screen.findByRole('button', { name: 'Войти' })).toBeOnTheScreen()
    await expectTheSplashToWaitForThe(LIGHT)

    await act(async () => mockScheme.set('dark'))
    await waitFor(() => expect(mockEvents).toEqual([`background ${LIGHT}`, 'background set', 'splash hidden', `background ${DARK}`]))
    await act(async () => mockLetBackgroundGo())
    await waitFor(() => expect(mockEvents).toEqual([`background ${LIGHT}`, 'background set', 'splash hidden', `background ${DARK}`, 'background set']))
  })

  it('a call that fails still lets the splash go', async () => {
    jest.mocked(SystemUI.setBackgroundColorAsync).mockImplementationOnce(async color => {
      mockEvents.push(`background ${String(color)}`)
      throw new Error('The root view could not be coloured.')
    })
    await renderRouter('./src/app', { initialUrl: '/' })
    expect(await screen.findByRole('button', { name: 'Войти' })).toBeOnTheScreen()
    await waitFor(() => expect(mockEvents).toEqual([`background ${LIGHT}`, 'splash hidden']))
  })
})
