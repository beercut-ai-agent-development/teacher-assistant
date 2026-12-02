// The cache's rules that no screen shows at once: how long the session's replies are kept.
import { chatKeys, type LiveConversation } from './queries'
import { createQueryClient } from './query-client'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

it('keeps the replies of a conversation off the screen for the session, past the 5-minute default', () => {
  const queryClient = createQueryClient()
  // A reply that came after the teacher left its conversation: written, never observed.
  const live: LiveConversation = { baseline: 0, turns: [] }
  queryClient.setQueryData(chatKeys.live('cnv_left'), live)
  jest.advanceTimersByTime(60 * 60 * 1000)
  expect(queryClient.getQueryData(chatKeys.live('cnv_left'))).toBe(live)
  queryClient.clear()
})
