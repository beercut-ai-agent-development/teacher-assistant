// Test doubles for native modules that have no JS implementation under Jest. Server responses are
// never mocked here: each test stubs `fetch` at the boundary (see src/test/server.ts).
import { fileSystemMock } from './src/test/file-system'
import { secureStoreMock } from './src/test/secure-store'

jest.mock('expo-secure-store', () => require('./src/test/secure-store').secureStoreMock)

jest.mock('expo-file-system', () => require('./src/test/file-system').fileSystemMock)

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}))

// Reanimated 4.7.1's own Jest mock (which expo-router's testing library loads) imports the real
// entry point, whose native initializer calls `setCSSEventHandler`, which the JS fallback of
// Reanimated throws on under Jest. Skipping that initializer lets the shipped mock load.
jest.mock('react-native-reanimated/src/initializers', () => ({ initializeReanimatedModule: () => undefined }))

afterEach(() => {
  secureStoreMock.__reset()
  fileSystemMock.__reset()
})
