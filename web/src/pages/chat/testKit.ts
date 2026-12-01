// Shared pieces of the conversation's tests: stubs in the backend's shapes and the steps of a turn.
import { screen, waitFor } from '@testing-library/react'
import { expect } from 'vitest'
import userEvent from '@testing-library/user-event'
import { agentReply } from '../../test/fixtures'
import { json, renderSignedIn, stubApi, type Handler } from '../../test/render'

export const conversationsStub: Record<string, Handler> = {
  'GET /api/conversations': () => json(200, { conversations: [] }),
}

/** After the first reply the page moves to /c/cnv_1 and reads its stored messages. */
export const historyAfterTurn = (text = 'Что сдавать по JOIN?'): Record<string, Handler> => ({
  'GET /api/conversations/cnv_1/messages': () =>
    json(200, {
      messages: [
        { role: 'user', content: text, created_at: '2026-12-02T08:00:00+09:00' },
        { role: 'assistant', content: 'текст', created_at: '2026-12-02T08:00:00+09:00' },
      ],
    }),
})

export const chatBodies = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls
    .filter(([url, init]) => url === '/api/chat' && init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)

export const callsTo = (fetchMock: ReturnType<typeof stubApi>, path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).split('?')[0] === path).length

export const composerInput = () => screen.getByRole('textbox', { name: 'Сообщение помощнику' })

export async function sendMessage(user: ReturnType<typeof userEvent.setup>, text: string) {
  const input = await screen.findByRole('textbox', { name: 'Сообщение помощнику' })
  await user.click(input)
  await user.keyboard(text)
  await user.keyboard('{Enter}')
}

/** Renders the chat at `/`, answers the first message with `reply`, and waits for it. */
export async function chatWith(reply: ReturnType<typeof agentReply>, stubs: Record<string, Handler> = {}, text = 'Что сдавать по JOIN?') {
  const user = userEvent.setup()
  const rendered = renderSignedIn('/', {
    ...conversationsStub,
    ...historyAfterTurn(text),
    'POST /api/chat': () => json(200, reply),
    ...stubs,
  })
  await sendMessage(user, text)
  // The reply is in the transcript (with or without a line of the turn).
  await waitFor(() => expect(document.querySelector('[data-reply]')).not.toBeNull())
  return { user, ...rendered }
}

