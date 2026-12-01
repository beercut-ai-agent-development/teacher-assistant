import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { apiError, submissions } from '../../test/fixtures'
import { findVisibleText } from '../../test/a11y'
import { json, renderSignedIn, type stubApi } from '../../test/render'

async function fileInput() {
  const labelled = await screen.findAllByLabelText('Файл работы')
  const input = labelled.find(el => el instanceof HTMLInputElement && el.type === 'file')
  if (!input) throw new Error('no file input labelled «Файл работы»')
  return input as HTMLInputElement
}

const posts = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')

describe('SubmissionsPage', () => {
  it('refuses a file over 64 KiB before sending it', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const { fetchMock } = renderSignedIn('/submissions', { 'GET /api/submissions': () => json(200, { submissions }) })

    const big = new File(['x'.repeat(64 * 1024 + 1)], 'big.sql', { type: 'application/sql' })
    await user.upload(await fileInput(), big)

    expect(await findVisibleText('Файл больше 64 КБ: такую работу сервер не примет.')).toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Загрузить' })
    expect(send).toHaveAttribute('aria-disabled', 'true')
    await user.click(send)
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('shows the server message for a binary file', async () => {
    const user = userEvent.setup({ applyAccept: false })
    renderSignedIn('/submissions', {
      'GET /api/submissions': () => json(200, { submissions }),
      'POST /api/submissions': () =>
        json(422, apiError('submission_not_text', 'Работа должна быть текстом в кодировке UTF-8.')),
    })

    const binary = new File([new Uint8Array([0, 159, 146, 150])], 'work.sql')
    await user.upload(await fileInput(), binary)
    await user.click(screen.getByRole('button', { name: 'Загрузить' }))

    expect(await findVisibleText('Работа должна быть текстом в кодировке UTF-8.')).toBeInTheDocument()
  })

  it('uploads a file as multipart with the file field', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const { fetchMock } = renderSignedIn('/submissions', {
      'GET /api/submissions': () => json(200, { submissions }),
      'POST /api/submissions': () =>
        json(201, { id: 'sub_file', name: 'ivanov.sql', size: 16, created_at: '2026-12-02T08:00:00+09:00' }),
    })

    const work = new File(['SELECT 1 FROM t;'], 'ivanov.sql', { type: 'application/sql' })
    await user.upload(await fileInput(), work)
    await user.click(screen.getByRole('button', { name: 'Загрузить' }))

    expect(await findVisibleText('Загружено: ivanov.sql')).toBeInTheDocument()
    const [call] = posts(fetchMock)
    expect(call[1]?.method).toBe('POST')
    const body = call[1]?.body
    expect(body).toBeInstanceOf(FormData)
    const sent = (body as FormData).get('file')
    expect(sent).toBeInstanceOf(File)
    expect((sent as File).name).toBe('ivanov.sql')
    expect(await (sent as File).text()).toBe('SELECT 1 FROM t;')
  })

  it('uploads pasted text as JSON', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/submissions', {
      'GET /api/submissions': () => json(200, { submissions }),
      'POST /api/submissions': () => json(201, { id: 'sub_new', name: 'work.sql', size: 9, created_at: '2026-12-02T08:00:00+09:00' }),
    })

    await user.click(await screen.findByRole('tab', { name: 'Вставить текст' }))
    await user.type(screen.getByRole('textbox', { name: 'Текст работы' }), 'SELECT 1;')
    await user.type(screen.getByRole('textbox', { name: /^Имя работы/ }), 'work.sql')
    await user.click(screen.getByRole('button', { name: 'Загрузить' }))

    expect(await findVisibleText('Загружено: work.sql')).toBeInTheDocument()
    expect(JSON.parse(String(posts(fetchMock)[0][1]?.body))).toEqual({ text: 'SELECT 1;', name: 'work.sql' })
  })

  it('«Проверить» opens the chat with the work attached', async () => {
    const user = userEvent.setup()
    const { router } = renderSignedIn('/submissions', { 'GET /api/submissions': () => json(200, { submissions }) })

    await user.click(await screen.findByRole('button', { name: 'Проверить practice4-partial.sql' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(router.state.location.state).toEqual({ submissionId: 'sub_90db46913103' })
  })

  it('shows the text of a work on request', async () => {
    const user = userEvent.setup()
    renderSignedIn('/submissions', {
      'GET /api/submissions': () => json(200, { submissions }),
      'GET /api/submissions/sub_90db46913103': () =>
        json(200, { ...submissions[0], text: 'SELECT o.id FROM orders AS o;' }),
    })

    await user.click(await screen.findByRole('button', { name: 'Открыть practice4-partial.sql' }))
    expect(await screen.findByTestId('submission-text')).toHaveTextContent('SELECT o.id FROM orders AS o;')
  })
})
