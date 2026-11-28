import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { REVOKE_DELAY_MS } from '../../app/saveFile'
import { files } from '../../test/fixtures'
import { json, renderSignedIn } from '../../test/render'

describe('FilesPage', () => {
  it('downloads a file with its name through the authorized request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    // Spies, not replacements: restored after the test by the shared setup.
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:presentation')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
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
    expect(createUrl).toHaveBeenCalledTimes(1)
    // The object URL lives a few seconds, long enough for the browser to start the download.
    expect(revokeUrl).not.toHaveBeenCalled()
    vi.advanceTimersByTime(REVOKE_DELAY_MS)
    expect(revokeUrl).toHaveBeenCalledWith('blob:presentation')
    const download = fetchMock.mock.calls.find(([url]) => String(url) === '/api/files/file_d80d0aee9110')
    expect(new Headers(download?.[1]?.headers).get('Authorization')).toBe('Bearer test-token')
  })

  it('says how to get a file when there are none', async () => {
    renderSignedIn('/files', { 'GET /api/files': () => json(200, { files: [] }) })
    expect(await screen.findByText('Файлов пока нет')).toBeInTheDocument()
    expect(screen.getByText('Попросите в чате сделать слайды, например «Сделай слайды по JOIN для ИС-21».')).toBeInTheDocument()
  })
})
