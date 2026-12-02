// The screens of «Ещё» and the drafts list: their rows, empty and error states, the upload of a
// work, the stand's switches, the reset, a download handed to the share sheet and «Проверить».
import { focusManager } from '@tanstack/react-query'
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { AccessibilityInfo } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import * as Sharing from 'expo-sharing'

import { TOKEN_KEY } from '@/session'
import {
  AUDIT,
  DRAFT_ASSIGNMENT,
  FILES,
  FLAGS,
  FLAGS_MATERIALS_DOWN,
  MATERIAL,
  MATERIALS,
  MATERIALS_DOWN,
  PUBLICATIONS,
  SUBMISSION,
  SUBMISSION_TOO_LARGE,
  SUBMISSIONS,
} from '../fixtures'
import { fileSystemMock } from '../file-system'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

// The first render loads the full route tree, including its native mocks, in a cold Jest process.
const COLD_ROUTER_TIMEOUT = 20_000

const SERVER_DOWN = apiError(500, 'internal_error', 'Внутренняя ошибка сервера.')

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

async function open(url: string, text: string) {
  await renderRouter('./src/app', { initialUrl: url })
  await screen.findByText(text)
  return userEvent.setup()
}

describe('every list has its rows, its empty state and its error state', () => {
  const LISTS = [
    { url: '/drafts', route: 'GET /api/drafts', full: { drafts: [DRAFT_ASSIGNMENT] }, empty: { drafts: [] }, row: DRAFT_ASSIGNMENT.current.title, emptyText: 'Черновиков пока нет', errorText: 'Не удалось загрузить черновики' },
    { url: '/more/publications', route: 'GET /api/publications', full: PUBLICATIONS, empty: { publications: [], total: 0 }, row: PUBLICATIONS.publications[0].title, emptyText: 'Публикаций пока нет', errorText: 'Не удалось загрузить журнал публикаций' },
    { url: '/submissions', route: 'GET /api/submissions', full: SUBMISSIONS, empty: { submissions: [] }, row: SUBMISSIONS.submissions[0].name, emptyText: 'Работ пока нет', errorText: 'Не удалось загрузить работы' },
    { url: '/more/files', route: 'GET /api/files', full: FILES, empty: { files: [] }, row: FILES.files[0].name, emptyText: 'Файлов пока нет', errorText: 'Не удалось загрузить файлы' },
    { url: '/more/materials', route: 'GET /api/materials', full: MATERIALS, empty: { documents: [] }, row: MATERIALS.documents[0].title, emptyText: 'Документов пока нет', errorText: 'Не удалось загрузить материалы' },
    { url: '/more/audit', route: 'GET /api/audit', full: AUDIT, empty: { records: [] }, row: 'Публикация', emptyText: 'Журнал действий пуст', errorText: 'Не удалось загрузить журнал действий' },
  ]

  for (const list of LISTS) {
    it(`${list.url}: rows`, async () => {
      stubServer({ ...SIGNED_IN_ROUTES, [list.route]: { body: list.full } })
      await renderRouter('./src/app', { initialUrl: list.url })
      expect((await screen.findAllByText(list.row)).length).toBeGreaterThan(0)
    }, COLD_ROUTER_TIMEOUT)
    it(`${list.url}: empty`, async () => {
      stubServer({ ...SIGNED_IN_ROUTES, [list.route]: { body: list.empty } })
      await renderRouter('./src/app', { initialUrl: list.url })
      expect(await screen.findByText(list.emptyText)).toBeOnTheScreen()
    })
    it(`${list.url}: error with the server sentence and «Повторить»`, async () => {
      stubServer({ ...SIGNED_IN_ROUTES, [list.route]: SERVER_DOWN })
      await renderRouter('./src/app', { initialUrl: list.url })
      expect(await screen.findByText(list.errorText)).toBeOnTheScreen()
      expect(screen.getByText('Внутренняя ошибка сервера.')).toBeOnTheScreen()
      expect(screen.getByRole('button', { name: 'Повторить' })).toBeOnTheScreen()
    })
  }

  it('materials say they are unavailable with the server sentence while the stand switch is on', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/materials': { status: 503, body: MATERIALS_DOWN } })
    await renderRouter('./src/app', { initialUrl: '/more/materials' })
    expect(await screen.findByText('Материалы сейчас недоступны')).toBeOnTheScreen()
    expect(screen.getByText(/Материалы курсов сейчас недоступны\. Повторите запрос позже\./)).toBeOnTheScreen()
  })

  it('the publications journal counts its records', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/publications': { body: PUBLICATIONS } })
    await renderRouter('./src/app', { initialUrl: '/more/publications' })
    expect(await screen.findByLabelText('Записей в журнале: 1')).toBeOnTheScreen()
  })

  it('the journal spins for the teacher\'s pull only, not while it reads the list again by itself', async () => {
    let answer: Promise<void> = Promise.resolve()
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/publications': async () => {
        await answer
        return { body: PUBLICATIONS }
      },
    })
    await renderRouter('./src/app', { initialUrl: '/more/publications' })
    await screen.findByLabelText('Записей в журнале: 1')
    const control = () => screen.getByTestId('publications-list').props.refreshControl.props
    const reads = () => requests.filter(r => r.path === '/api/publications').length

    // The app comes back to the front and reads the journal again: the list stays, quietly.
    let release = () => undefined as void
    answer = new Promise(resolve => {
      release = resolve
    })
    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    // The query tells the screen on a timer (faked by the router's test render): let it render the read in flight.
    await act(async () => {
      jest.advanceTimersByTime(0)
    })
    expect(reads()).toBe(2)
    expect(control().refreshing).toBe(false)
    expect(screen.getByLabelText('Записей в журнале: 1')).toBeOnTheScreen()

    // The teacher pulls: the spinner shows until the read ends.
    await act(async () => control().onRefresh())
    expect(control().refreshing).toBe(true)
    await act(async () => release())
    await waitFor(() => expect(control().refreshing).toBe(false))
    focusManager.setFocused(undefined)
  })
})

describe('works', () => {
  it('a picked file over 64 KiB is refused with the server sentence before it is read or sent', async () => {
    const BIG = 'file:///cache/DocumentPicker/big.sql'
    // The server's limit (MAX_SUBMISSION_BYTES in app/api/routes/submissions.py) and one byte more.
    await new fileSystemMock.File(BIG).write(new Uint8Array(64 * 1024 + 1).fill(65))
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: BIG, name: 'big.sql', size: 64 * 1024 + 1, mimeType: 'application/sql', lastModified: 0 }],
    } as DocumentPicker.DocumentPickerResult)
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      'POST /api/submissions': { status: 413, body: SUBMISSION_TOO_LARGE },
    })
    const user = await open('/submissions', 'Загрузить работу')
    await user.press(screen.getByRole('button', { name: 'Выбрать файл' }))
    expect(await screen.findByText('Работа не загружена')).toBeOnTheScreen()
    expect(screen.getByText(SUBMISSION_TOO_LARGE.error.message)).toBeOnTheScreen()
    expect(requests.filter(r => r.method === 'POST')).toEqual([])
  })

  it('a picked file of exactly 64 KiB goes to the server, which decides', async () => {
    const EDGE = 'file:///cache/DocumentPicker/edge.sql'
    await new fileSystemMock.File(EDGE).write(new Uint8Array(64 * 1024).fill(65))
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: EDGE, name: 'edge.sql', size: 64 * 1024, mimeType: 'application/sql', lastModified: 0 }],
    } as DocumentPicker.DocumentPickerResult)
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      'POST /api/submissions': { status: 201, body: { id: 'sub_edge', name: 'edge.sql', size: 64 * 1024, created_at: '2026-12-02T08:00:00+09:00' } },
    })
    const user = await open('/submissions', 'Загрузить работу')
    await user.press(screen.getByRole('button', { name: 'Выбрать файл' }))
    expect(await screen.findByText('Загружено: edge.sql')).toBeOnTheScreen()
    expect(requests.filter(r => r.method === 'POST' && r.path === '/api/submissions')).toHaveLength(1)
  })

  it('pasted text goes as JSON with its name', async () => {
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      'POST /api/submissions': { status: 201, body: { id: 'sub_new', name: 'ivanov.sql', size: 9, created_at: '2026-12-02T08:00:00+09:00' } },
    })
    const user = await open('/submissions/paste', 'Текст работы')
    await user.type(screen.getByLabelText('Текст работы'), 'SELECT 1;')
    await user.type(screen.getByLabelText('Имя работы, необязательно'), 'ivanov.sql')
    await user.press(screen.getByRole('button', { name: 'Загрузить' }))
    expect(await screen.findByText('Загружено: ivanov.sql')).toBeOnTheScreen()
    expect(requests.find(r => r.method === 'POST')?.body).toEqual({ text: 'SELECT 1;', name: 'ivanov.sql' })
  })

  it('«Проверить» opens the chat with the work attached as submissionId', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/submissions': { body: SUBMISSIONS },
      [`GET /api/submissions/${SUBMISSION.id}`]: { body: SUBMISSION },
    })
    const user = await open('/submissions', SUBMISSION.name)
    await user.press(screen.getByRole('button', { name: 'Проверить' }))
    expect(await screen.findByText(new RegExp(`Прикреплена работа «${SUBMISSION.name}»`))).toBeOnTheScreen()
    expect(screen).toHavePathname('/')
    expect(screen).toHaveSearchParams({ submissionId: SUBMISSION.id })
  })

  it('shows the text of a work with line numbers', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, [`GET /api/submissions/${SUBMISSION.id}`]: { body: SUBMISSION } })
    await open(`/submissions/${SUBMISSION.id}`, SUBMISSION.name)
    expect(screen.getByTestId('submission-code')).toHaveTextContent(SUBMISSION.text.split('\n')[0], { exact: false })
    expect(screen.getByRole('button', { name: 'Проверить в чате' })).toBeOnTheScreen()
  })
})

describe('files', () => {
  it('downloads with the bearer header into the downloads folder and opens the share sheet', async () => {
    const file = FILES.files[0]
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/files': { body: FILES },
      [`GET /api/files/${file.id}`]: {
        file: {
          bytes: new Uint8Array([80, 75, 3, 4]),
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'Content-Disposition': "attachment; filename=\"SQL JOIN, __-21.pptx\"; filename*=UTF-8''SQL%20JOIN%2C%20%D0%98%D0%A1-21.pptx",
          },
        },
      },
    })
    const user = await open('/more/files', file.name)
    await user.press(screen.getByRole('button', { name: 'Скачать' }))
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalled())
    const [uri, options] = jest.mocked(Sharing.shareAsync).mock.calls[0]
    expect(uri).toBe('file:///cache/downloads/SQL JOIN, ИС-21.pptx')
    expect(options?.UTI).toBe('org.openxmlformats.presentationml.presentation')
    expect(fileSystemMock.__files()).toEqual(['file:///cache/downloads/SQL JOIN, ИС-21.pptx'])
    const download = requests.find(r => r.path === `/api/files/${file.id}`)
    expect(download?.headers.Authorization).toBe('Bearer token-demo-1')
  })

  it('says which file was not downloaded and why', async () => {
    const file = FILES.files[0]
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/files': { body: FILES }, [`GET /api/files/${file.id}`]: apiError(404, 'file_not_found', 'Файл не найден.') })
    const user = await open('/more/files', file.name)
    await user.press(screen.getByRole('button', { name: 'Скачать' }))
    expect(await screen.findByText(`«${file.name}» не скачан. Файл не найден.`)).toBeOnTheScreen()
    expect(Sharing.shareAsync).not.toHaveBeenCalled()
  })
})

describe('materials', () => {
  it('opens a cited section marked with the highlighter, and saves an edit with PUT', async () => {
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/materials/db/praktika-4': { body: MATERIAL },
      'PUT /api/materials/db/praktika-4': { body: { anchors: ['db/praktika-4#intro'] } },
    })
    const user = await open('/more/materials/db/praktika-4?section=zadanie', 'Задание')
    expect(screen.getByTestId('section-zadanie')).toBeOnTheScreen()
    await user.press(screen.getAllByRole('button', { name: 'Изменить' })[0])
    await user.type(screen.getByLabelText('Текст документа'), '\nНовая строка.')
    await user.press(screen.getAllByRole('button', { name: 'Сохранить' })[0])
    expect(await screen.findByText('Сохранено')).toBeOnTheScreen()
    expect(requests.find(r => r.method === 'PUT')?.body).toEqual({ markdown: `${MATERIAL.markdown}\nНовая строка.` })
  })
})

describe('the stand', () => {
  it('each switch shows the server state after the request', async () => {
    let state = FLAGS
    const { requests } = stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/demo/flags': () => ({ body: state }),
      'POST /api/demo/flags': ({ body }) => {
        const asked = body as Record<string, boolean>
        // The server turns materials off as asked, but refuses to change the schedule here.
        state = 'materials_down' in asked ? FLAGS_MATERIALS_DOWN : state
        return { body: state }
      },
    })
    const user = await open('/more/stand', 'Материалы недоступны')
    const materials = screen.getByTestId('flag-materials_down')
    expect(materials.props.value).toBe(false)
    await act(async () => fireEvent(materials, 'valueChange', true))
    await waitFor(() => expect(screen.getByTestId('flag-materials_down').props.value).toBe(true))
    expect(requests.find(r => r.method === 'POST')?.body).toEqual({ materials_down: true })

    const schedule = screen.getByTestId('flag-schedule_down')
    await act(async () => fireEvent(schedule, 'valueChange', true))
    await waitFor(() => expect(requests.filter(r => r.method === 'POST')).toHaveLength(2))
    await waitFor(() => expect(screen.getByTestId('flag-schedule_down').props.value).toBe(false))
    void user
  })

  it('shows the server sentence when a switch is refused, and the server state stays', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/demo/flags': { body: FLAGS },
      'POST /api/demo/flags': apiError(500, 'internal_error', 'Внутренняя ошибка сервера.'),
    })
    await open('/more/stand', 'Расписание недоступно')
    await act(async () => fireEvent(screen.getByTestId('flag-schedule_down'), 'valueChange', true))
    expect(await screen.findByText('Переключатель не изменён')).toBeOnTheScreen()
    expect(screen.getByTestId('flag-schedule_down').props.value).toBe(false)
  })

  it('resets the demo set only after the confirmation, then returns to sign-in', async () => {
    const { requests } = stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/demo/flags': { body: FLAGS }, 'POST /api/demo/reset': { body: { status: 'ok' } } })
    const user = await open('/more/stand', 'Сбросить демо-набор')
    await user.press(screen.getByRole('button', { name: 'Сбросить демо-набор' }))
    expect(screen.getByText('Сбросить демо-набор?')).toBeOnTheScreen()
    expect(requests.some(r => r.path === '/api/demo/reset')).toBe(false)
    await user.press(screen.getByRole('button', { name: 'Сбросить' }))
    expect(await screen.findByText('Войти в демо-роль')).toBeOnTheScreen()
    expect(requests.filter(r => r.path === '/api/demo/reset')).toHaveLength(1)
    expect(secureStoreMock.__peek(TOKEN_KEY)).toBeNull()
  })

  it('two lines that fail together are both told to VoiceOver, the second after the first', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/demo/flags': SERVER_DOWN, 'GET /api/model/usage': SERVER_DOWN })
    await open('/more/stand', 'Не удалось прочитать переключатели')
    expect(await screen.findByText('Квота не загрузилась')).toBeOnTheScreen()
    expect(announce.mock.calls).toContainEqual(['Не удалось прочитать переключатели. Внутренняя ошибка сервера.', { queue: true }])
    expect(announce.mock.calls).toContainEqual(['Квота не загрузилась. Внутренняя ошибка сервера.', { queue: true }])
    expect(announce.mock.calls.every(([, options]) => options?.queue === true)).toBe(true)
  })

  it('keeps the last quota while its minute\'s refresh fails, and says nothing about it', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const quota = { configured: true, offline: false, used: 8, remaining: 42, tokens: null, remaining_tokens: null }
    let fails = false
    let reads = 0
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/demo/flags': { body: FLAGS },
      'GET /api/model/usage': () => {
        reads += 1
        return fails ? SERVER_DOWN : { body: quota }
      },
    })
    await open('/more/stand', 'Запросов осталось')
    fails = true
    const before = reads
    await act(async () => jest.advanceTimersByTime(60_000))
    await waitFor(() => expect(reads).toBe(before + 1))
    // The failed answer reaches the screen on the next ticks of the (fake) clock.
    for (let tick = 0; tick < 3; tick += 1) await act(async () => jest.advanceTimersByTime(50))
    expect(screen.getByText('Запросов осталось')).toBeOnTheScreen()
    expect(screen.queryByText('Квота не загрузилась')).toBeNull()
    expect(announce.mock.calls.filter(([message]) => String(message).startsWith('Квота'))).toHaveLength(0)
  })
})
