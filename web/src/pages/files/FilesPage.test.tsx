import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { files } from '../../test/fixtures'
import { json, renderSignedIn } from '../../test/render'

describe('FilesPage', () => {
  it('downloads a file with its name through the authorized request', async () => {
    const user = userEvent.setup()
    const createUrl = vi.fn(() => 'blob:presentation')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }))
    const clicks: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.download)
    })
    const { fetchMock } = renderSignedIn('/files', {
      'GET /api/files': () => json(200, { files }),
      'GET /api/files/file_d80d0aee9110': () =>
        new Response(new Blob(['pptx']), {
          status: 200,
          headers: {
            'Content-Disposition': "attachment; filename=\"SQL JOIN, __-21.pptx\"; filename*=UTF-8''SQL%20JOIN%2C%20%D0%98%D0%A1-21.pptx",
          },
        }),
    })

    expect(await screen.findByText('SQL JOIN, ИС-21.pptx')).toBeInTheDocument()
    expect(screen.getByText('22,3 КБ')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Скачать SQL JOIN, ИС-21.pptx' }))

    await waitFor(() => expect(clicks).toEqual(['SQL JOIN, ИС-21.pptx']))
    const download = fetchMock.mock.calls.find(([url]) => String(url) === '/api/files/file_d80d0aee9110')
    expect(new Headers(download?.[1]?.headers).get('Authorization')).toBe('Bearer test-token')
  })

  it('says how to get a file when there are none', async () => {
    renderSignedIn('/files', { 'GET /api/files': () => json(200, { files: [] }) })
    expect(await screen.findByText('Файлов пока нет')).toBeInTheDocument()
    expect(screen.getByText('Попросите в чате сделать слайды, например «Сделай слайды по JOIN для ИС-21».')).toBeInTheDocument()
  })
})
