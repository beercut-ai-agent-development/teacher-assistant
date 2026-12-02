// The cache's rules that no screen shows at once: how long the session's replies are kept, and
// when a failed read stops being kept through the next read.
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

it('forgets a failed read when the query is reset: the next read is a first one, with nothing to keep', async () => {
  const queryClient = createQueryClient()
  const key = ['a-read']
  await queryClient.prefetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error('failed')), retry: false })
  expect(queryClient.getQueryState(key)?.status).toBe('error')

  await queryClient.resetQueries({ queryKey: key })
  let answer: (value: string) => void = () => undefined
  const read = queryClient.fetchQuery({ queryKey: key, queryFn: () => new Promise<string>(resolve => (answer = resolve)) })
  expect(queryClient.getQueryState(key)?.status).toBe('pending')
  answer('read')
  await read
  queryClient.clear()
})
