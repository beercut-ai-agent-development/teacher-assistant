// The working screens' edges the first review asked to pin down: the picker accepts any file and
// the server decides; a refused picker is reported; the 64 KiB rule through pasted text; one
// download at a time; the share sheet's own failure; the third stand switch; the material editor's
// «Сохранить» in the header.
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

import { setAuthToken } from '@/api/client'
import { AbandonedDownload, saveFile } from '@/lib/saveFile'
import { TOKEN_KEY } from '@/session'
import { FILES, FLAGS, MATERIAL, SUBMISSION_TOO_LARGE, SUBMISSIONS } from '../fixtures'
import { fileSystemMock } from '../file-system'
import { secureStoreMock } from '../secure-store'
import { SIGNED_IN_ROUTES, stubServer } from '../server'

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

async function open(url: string, text: string) {
  await renderRouter('./src/app', { initialUrl: url })
  await screen.findByText(text)
  return userEvent.setup()
}

const PPTX = {
  bytes: new Uint8Array([80, 75, 3, 4]),
  headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Content-Disposition': 'attachment; filename="slides.pptx"' },
}

describe('works', () => {
  it('the picker offers any file (a .sql is a dynamic type on iOS) and sends it as a file part with its own name', async () => {
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/DocumentPicker/7F3A.sql', name: 'Иванов, практика 4.sql', size: 117, mimeType: undefined, lastModified: 0 }],
    } as unknown as DocumentPicker.DocumentPickerResult)
    const appended: [string, unknown][] = []
    const append = jest.spyOn(FormData.prototype, 'append').mockImplementation((name: string, value: unknown) => {
      appended.push([name, value])
    })
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      'POST /api/submissions': { status: 201, body: { id: 'sub_new', name: 'practice4.sql', size: 117, created_at: '2026-12-02T08:00:00+09:00' } },
    })
    const user = await open('/submissions', 'Загрузить работу')
    await user.press(screen.getByRole('button', { name: 'Выбрать файл' }))
    expect(await screen.findByText('Загружено: practice4.sql')).toBeOnTheScreen()
    const options = jest.mocked(DocumentPicker.getDocumentAsync).mock.calls[0][0]
    expect(options?.type).toContain('*/*')
    // Expo's fetch, the global fetch since SDK 58, encodes a part only from a Blob such as
    // expo-file-system's `File`; React Native's {uri, name, type} object it refuses before any
    // request is made. The picked name goes as its own field: the copy in the cache is renamed.
    expect(appended).toEqual([['name', 'Иванов, практика 4.sql'], ['file', expect.any(File)]])
    expect((appended[1][1] as File).uri).toBe('file:///cache/DocumentPicker/7F3A.sql')
    append.mockRestore()
  })

  it('says so when the picker itself fails', async () => {
    jest.mocked(DocumentPicker.getDocumentAsync).mockRejectedValueOnce(new Error('picker busy'))
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/submissions': { body: SUBMISSIONS } })
    const user = await open('/submissions', 'Загрузить работу')
    await user.press(screen.getByRole('button', { name: 'Выбрать файл' }))
    expect(await screen.findByText('Файл не выбран')).toBeOnTheScreen()
  })

  it('pasted text over 64 KiB goes to the server, and its sentence is shown', async () => {
    const big = 'x'.repeat(66 * 1024)
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      'POST /api/submissions': { status: 413, body: SUBMISSION_TOO_LARGE },
    })
    const user = await open('/submissions/paste', 'Текст работы')
    await act(async () => fireEvent.changeText(screen.getByLabelText('Текст работы'), big))
    expect(screen.getByText('66 КБ из 64 КБ')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Загрузить' }))
    expect(await screen.findByText('Работа больше 64 КБ.')).toBeOnTheScreen()
    expect((requests.find(r => r.method === 'POST')?.body as { text: string }).text).toHaveLength(big.length)
  })
})

describe('files', () => {
  const two = { files: [FILES.files[0], { ...FILES.files[0], id: 'file_second0001', name: 'Второй.pptx' }] }

  it('refuses a second download while one is running', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/files': { body: two },
      [`GET /api/files/${two.files[0].id}`]: async () => {
        await held
        return { file: PPTX }
      },
      [`GET /api/files/${two.files[1].id}`]: { file: PPTX },
    })
    const user = await open('/more/files', 'Второй.pptx')
    const [first, second] = screen.getAllByRole('button', { name: 'Скачать' })
    await user.press(first)
    fireEvent.press(second)
    await act(async () => release())
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1))
    expect(requests.filter(r => r.path.startsWith('/api/files/file_'))).toHaveLength(1)
  })

  it('a failure of the share sheet is not reported as a failed download', async () => {
    jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('sheet failed'))
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/files': { body: FILES }, [`GET /api/files/${FILES.files[0].id}`]: { file: PPTX } })
    const user = await open('/more/files', FILES.files[0].name)
    await user.press(screen.getByRole('button', { name: 'Скачать' }))
    expect(await screen.findByText('Меню «Поделиться» не открылось')).toBeOnTheScreen()
    expect(screen.queryByText(/не скачан/)).toBeNull()
  })

  it('says when sharing is not available on the device', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(false)
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/files': { body: FILES }, [`GET /api/files/${FILES.files[0].id}`]: { file: PPTX } })
    const user = await open('/more/files', FILES.files[0].name)
    await user.press(screen.getByRole('button', { name: 'Скачать' }))
    expect(await screen.findByText('Меню «Поделиться» недоступно на этом устройстве')).toBeOnTheScreen()
  })
})

describe('the stand', () => {
  it('the switch «Требование PDF к практике 4» sends pdf_conflict and shows the server state', async () => {
    let state = FLAGS
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/demo/flags': () => ({ body: state }),
      'POST /api/demo/flags': () => {
        state = { flags: { ...FLAGS.flags, pdf_conflict: true } }
        return { body: state }
      },
    })
    await open('/more/stand', 'Требование PDF к практике 4')
    await act(async () => fireEvent(screen.getByTestId('flag-pdf_conflict'), 'valueChange', true))
    await waitFor(() => expect(screen.getByTestId('flag-pdf_conflict').props.value).toBe(true))
    expect(requests.find(r => r.method === 'POST')?.body).toEqual({ pdf_conflict: true })
  })
})

describe('materials', () => {
  it('keeps «Сохранить» in the header while the document is edited', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/materials/db/praktika-4': { body: MATERIAL } })
    const user = await open('/more/materials/db/praktika-4', 'Задание')
    await user.press(screen.getAllByRole('button', { name: 'Изменить' })[0])
    expect((await screen.findAllByTestId('header-save'))[0]).toBeOnTheScreen()
  })
})

describe('a download in flight during sign-out', () => {
  it('leaves no file behind and opens no share sheet', async () => {
    setAuthToken('token-demo-1')
    stubServer({
      [`GET /api/files/${FILES.files[0].id}`]: async () => {
        // The teacher signs out while the bytes are on their way.
        setAuthToken(null)
        return { file: PPTX }
      },
    })
    await expect(saveFile(FILES.files[0])).rejects.toBeInstanceOf(AbandonedDownload)
    expect(fileSystemMock.__files()).toEqual([])
    expect(Sharing.shareAsync).not.toHaveBeenCalled()
  })
})
