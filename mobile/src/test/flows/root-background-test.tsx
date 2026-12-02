// What shows between the splash and the first screen is the root view behind the screens. With no
// colour of its own iOS paints it black in dark mode, for a few frames after the splash. So the app
// sets it to the paper of the scheme and lets the splash go only once that is done, signed in or not.
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'

import { TOKEN_KEY } from '@/session'
import { palettes } from '@/theme'
import { secureStoreMock } from '../secure-store'
import { SIGNED_IN_ROUTES, stubServer } from '../server'

const mockEvents: string[] = []
let mockScheme: 'light' | 'dark' = 'light'
let mockLetBackgroundGo: () => void = () => undefined

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockScheme }))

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
    mockScheme = scheme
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
