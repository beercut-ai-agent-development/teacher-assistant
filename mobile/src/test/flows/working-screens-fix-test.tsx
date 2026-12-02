// The working screens' edges the first review asked to pin down: the picker accepts any file and
// sends it as the phone's fetch can; a refused picker is reported; the 64 KiB rule through pasted text; one
// download at a time; the share sheet's own failure; the third stand switch; the material editor's
// «Сохранить» in the header.
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import * as DocumentPicker from 'expo-document-picker'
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

// The phone's FormData: React Native's, patched by Expo's runtime (expo/src/winter/runtime.native.ts).
// Jest's own global is Node's, which turns any object into "[object Object]" and so can never
// refuse a part the phone refuses.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ReactNativeFormData = require('react-native/Libraries/Network/FormData').default as new () => object
class DeviceFormData extends ReactNativeFormData {}
// jest-expo stubs the patch out (it is "for native runtime only"); the phone runs the real one.
const { installFormDataPatch } = jest.requireActual<{ installFormDataPatch: (target: unknown) => void }>('expo/src/winter/FormData')
installFormDataPatch(DeviceFormData)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { convertFormDataAsync } = require('expo/src/winter/fetch/convertFormData') as {
  convertFormDataAsync: (form: FormData) => Promise<{ body: Uint8Array; boundary: string }>
}

const PPTX = {
  bytes: new Uint8Array([80, 75, 3, 4]),
  headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Content-Disposition': 'attachment; filename="slides.pptx"' },
}

describe('works', () => {
  it('the picker offers any file (a .sql is a dynamic type on iOS) and sends it as a file part with its own name', async () => {
    const PICKED = 'file:///cache/DocumentPicker/7F3A.sql'
    await new fileSystemMock.File(PICKED).write('SELECT 1;')
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: PICKED, name: 'Иванов, практика 4.sql', size: 9, mimeType: undefined, lastModified: 0 }],
    } as unknown as DocumentPicker.DocumentPickerResult)
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      'POST /api/submissions': { status: 201, body: { id: 'sub_new', name: 'Иванов, практика 4.sql', size: 9, created_at: '2026-12-02T08:00:00+09:00' } },
    })
    const jestFormData = globalThis.FormData
    globalThis.FormData = DeviceFormData as unknown as typeof FormData
    try {
      const user = await open('/submissions', 'Загрузить работу')
      await user.press(screen.getByRole('button', { name: 'Выбрать файл' }))
      expect(await screen.findByText('Загружено: Иванов, практика 4.sql')).toBeOnTheScreen()
    } finally {
      globalThis.FormData = jestFormData
    }
    const options = jest.mocked(DocumentPicker.getDocumentAsync).mock.calls[0][0]
    expect(options?.type).toContain('*/*')
    // What leaves the phone: Expo's fetch encodes the form with this encoder, which refuses a part
    // that is neither a string, a Blob nor an object with `bytes()` (React Native's {uri, name,
    // type} was refused so, before any request). The boundary is left to fetch.
    const upload = requests.find(r => r.method === 'POST' && r.path === '/api/submissions')
    expect(upload?.headers['Content-Type']).toBeUndefined()
    const { body, boundary } = await convertFormDataAsync(upload?.body as FormData)
    const sent = new TextDecoder().decode(body)
    // The picked name goes as its own field (the copy in the cache is renamed); the file with its bytes.
    expect(sent).toBe(
      `--${boundary}\r\ncontent-disposition: form-data; name="name"\r\n\r\nИванов, практика 4.sql\r\n`
        + `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="7F3A.sql"\r\n\r\nSELECT 1;\r\n`
        + `--${boundary}--\r\n`,
    )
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
