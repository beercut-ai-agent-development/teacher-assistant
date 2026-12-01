import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'

import { TOKEN_KEY } from '@/session'

import { secureStoreMock } from '../secure-store'
import { SIGNED_IN_ROUTES, stubServer } from '../server'

it('sends a chat message and displays the reply and its source', async () => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
  const question = 'Что сдавать по JOIN?'
  const answer = 'Сдайте два SQL-запроса.'
  const { requests } = stubServer({
    ...SIGNED_IN_ROUTES,
    'POST /api/chat': {
      body: {
        conversation_id: 'cnv_beta', text: answer, trace: [], offline: true, drafts: [], files: [],
        sources: [{ anchor: 'db/praktika-4#zadanie', title: 'Практика 4' }],
      },
    },
    'GET /api/conversations/cnv_beta/messages': {
      body: {
        messages: [
          { role: 'user', content: question, created_at: '2026-12-02T08:00:00+09:00' },
          { role: 'assistant', content: answer, created_at: '2026-12-02T08:00:01+09:00' },
        ],
      },
    },
  })

  await renderRouter('./src/app', { initialUrl: '/' })
  const composer = await screen.findByLabelText('Сообщение')
  await act(async () => fireEvent.changeText(composer, question))
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Отправить' })))

  expect(await screen.findByText(answer)).toBeOnTheScreen()
  expect(await screen.findByRole('button', { name: '[1] Практика 4' })).toBeOnTheScreen()
  expect(requests.find(request => request.path === '/api/chat')?.body).toEqual({
    text: question,
    presentation_template: 'sage',
  })
  expect(screen.getByLabelText('Сообщение')).toHaveProp('value', '')
}, 20_000)
