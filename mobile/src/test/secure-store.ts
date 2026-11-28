// An in-memory keychain with the same async API as expo-secure-store.
const items = new Map<string, string>()

export const secureStoreMock = {
  getItemAsync: jest.fn(async (key: string) => items.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    items.set(key, value)
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    items.delete(key)
  }),
  /** Puts a value in the keychain before the app starts (a teacher who signed in earlier). */
  __seed(key: string, value: string) {
    items.set(key, value)
  },
  __peek(key: string): string | null {
    return items.get(key) ?? null
  },
  __reset() {
    items.clear()
  },
}
