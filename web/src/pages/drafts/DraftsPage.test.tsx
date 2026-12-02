import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { apiError, draft, draftVersion, feedbackDraft, preview, publication } from '../../test/fixtures'
import { expectAnnounced, findVisibleText, notInLiveRegion } from '../../test/a11y'
import { deferred, json, renderSignedIn, testProfile } from '../../test/render'
import { collectConsoleErrors, nativeClick, withBrowserScheduling } from '../../test/browserScheduling'

const assignment = draft()
const versions = [draftVersion(), draftVersion({ version: 1, title: 'Практика 4 (первый вариант)', body: 'Первый текст задания.', content_hash: 'hash-v1', created_at: '2026-12-02T07:50:00+09:00' })]

function sheetStubs(overrides = {}) {
  return {
    'GET /api/drafts/drf_assign': () => json(200, assignment),
    'GET /api/drafts/drf_assign/versions': () => json(200, { versions }),
    ...overrides,
  }
}

function bodyOf(init: RequestInit | undefined) {
  return JSON.parse(String(init?.body))
}

describe('DraftsPage: the table', () => {
  it('lists the drafts with their kind, course and group, each opening its sheet', async () => {
    const { router } = renderSignedIn('/drafts', {
      'GET /api/drafts': () => json(200, { drafts: [assignment, feedbackDraft] }),
      ...sheetStubs(),
    })

    const link = await screen.findByRole('link', { name: 'Практика 4. Соединения таблиц (JOIN)' })
    expect(screen.getByRole('link', { name: 'Отзыв: practice4-partial.sql' })).toBeInTheDocument()
    expect(screen.getAllByText('Задание').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Отзыв на работу').length).toBeGreaterThan(0)

    await userEvent.click(link)
    await waitFor(() => expect(router.state.location.pathname).toBe('/drafts/drf_assign'))
  })

  it('says how to fill an empty list', async () => {
    renderSignedIn('/drafts', { 'GET /api/drafts': () => json(200, { drafts: [] }) })
    expect(await screen.findByText('Черновиков пока нет')).toBeInTheDocument()
    expect(screen.getByText('Попросите в чате подготовить задание или объявление.')).toBeInTheDocument()
  })
})

describe('DraftSheet on the draft page', () => {
  it('saves an edit with PATCH of the changed field and shows the new version', async () => {
    const user = userEvent.setup()
    const saved = draft({}, { version: 3, body: 'Новый текст задания.', content_hash: 'hash-v3' })
    const { fetchMock } = renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({ 'PATCH /api/drafts/drf_assign': () => json(200, saved) }),
    )

    expect(await screen.findByText('Версия 2', { selector: '[data-token] *, [data-token]' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Изменить' }))
    const body = screen.getByRole('textbox', { name: 'Текст' })
    await user.clear(body)
    await user.type(body, 'Новый текст задания.')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await findVisibleText('Сохранено, версия 3')).toBeInTheDocument()
    await expectAnnounced('Сохранено, версия 3', 'polite')
    expect(screen.getByText('Версия 3', { selector: '[data-token] *, [data-token]' })).toBeInTheDocument()
    expect(screen.getByText('Новый текст задания.')).toBeInTheDocument()
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(bodyOf(patch?.[1])).toEqual({ body: 'Новый текст задания.' })
  })

  it('clears the deadline with null', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({ 'PATCH /api/drafts/drf_assign': () => json(200, draft({}, { version: 3, deadline: null })) }),
    )

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    await user.click(screen.getByRole('button', { name: 'Убрать срок' }))
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await findVisibleText('Сохранено, версия 3')).toBeInTheDocument()
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(bodyOf(patch?.[1])).toEqual({ deadline: null })
    expect(screen.getByText('Группа ИС-21, срок не задан')).toBeInTheDocument()
  })

  it('shows the server message at the group field when the group is not of the course', async () => {
    const user = userEvent.setup()
    renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({
        'GET /api/me': () =>
          json(200, {
            ...testProfile,
            courses: [{ id: 'db', title: 'Базы данных', can_publish: true, groups: ['ИС-21', 'ИС-22'] }],
          }),
        'PATCH /api/drafts/drf_assign': () =>
          json(422, apiError('validation_error', 'Группа не относится к курсу черновика.', { field: 'group_id' })),
      }),
    )

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    await user.click(screen.getByRole('combobox', { name: 'Группа' }))
    await user.click(await screen.findByRole('option', { name: 'ИС-22' }))
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    // The server's message is the group field's own status, not a banner elsewhere.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Группа' })).toHaveAccessibleDescription(
        /Группа не относится к курсу черновика\./,
      ),
    )
    expect(screen.queryByRole('heading', { name: 'Не сохранено' })).toBeNull()
    // The editor stays open with the typed values, nothing is saved.
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeInTheDocument()
    expect(screen.queryByText(/Сохранено/, notInLiveRegion)).toBeNull()
  })

  it('lists the versions newest first and reads an older one', async () => {
    const user = userEvent.setup()
    renderSignedIn('/drafts/drf_assign', sheetStubs())

    const list = await screen.findByRole('list', { name: 'Версии' })
    const items = within(list).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Версия 2')
    expect(items[1]).toHaveTextContent('Версия 1')

    await user.click(within(list).getByRole('button', { name: /Версия 1/ }))
    expect(await screen.findByText('Первый текст задания.')).toBeInTheDocument()
    expect(screen.getByText('Вы читаете версию 1. Текущая — версия 2.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull()

    // An older version is for reading: it offers neither an edit nor a publication.
    expect(screen.queryByRole('button', { name: 'Подготовить публикацию' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Вернуться к текущей' }))
    expect(await screen.findByRole('button', { name: 'Изменить' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Подготовить публикацию' })).toBeInTheDocument()
  })

  it('names the draft at level 2 and its sections one level below', async () => {
    renderSignedIn('/drafts/drf_assign', sheetStubs())
    expect(await screen.findByRole('heading', { level: 2, name: 'Практика 4. Соединения таблиц (JOIN)' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Публикация' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 3, name: 'Версии' })).toBeInTheDocument()
  })

  it('offers the preparation again after a cancelled preview', async () => {
    const user = userEvent.setup()
    let prepared = 0
    const { fetchMock } = renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({
        // Every preparation gets a new preview, as on the server.
        'POST /api/drafts/drf_assign/preview': () => json(200, preview({ id: `prv_${++prepared}` })),
        'POST /api/previews/prv_1/cancel': () => json(200, preview({ status: 'cancelled' })),
      }),
    )

    await user.click(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    await user.click(await screen.findByRole('button', { name: 'Отменить' }))
    expect(await screen.findByText('Публикация отменена')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/drafts/drf_assign/preview'))).toHaveLength(2),
    )
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeInTheDocument()
    expect(screen.queryByText('Публикация отменена')).toBeNull()
  })

  it('drops an open preview when the draft is edited', async () => {
    const user = userEvent.setup()
    renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({
        'POST /api/drafts/drf_assign/preview': () => json(200, preview()),
        'PATCH /api/drafts/drf_assign': () => json(200, draft({}, { version: 3, body: 'Новый текст.', content_hash: 'hash-v3' })),
      }),
    )

    await user.click(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Изменить' }))
    const body = screen.getByRole('textbox', { name: 'Текст' })
    await user.clear(body)
    await user.type(body, 'Новый текст.')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await findVisibleText('Сохранено, версия 3')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Подготовить публикацию' })).toBeInTheDocument()
  })

  it('asks before leaving the editor with unsaved changes', async () => {
    const user = userEvent.setup()
    const { router } = renderSignedIn('/drafts/drf_assign', {
      ...sheetStubs(),
      'GET /api/drafts': () => json(200, { drafts: [assignment] }),
    })

    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByRole('textbox', { name: 'Заголовок' }), ' (черновик)')

    // The editor's own way out asks first; «Остаться» keeps the typed text.
    await user.click(screen.getByRole('button', { name: 'Отменить правку' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Остаться' }))
    expect(screen.getByRole('textbox', { name: 'Заголовок' })).toHaveValue('Практика 4. Соединения таблиц (JOIN) (черновик)')

    // A route change asks too; «Уйти без сохранения» goes.
    await user.click(screen.getByRole('link', { name: 'Все черновики' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/drafts'))
  })

  async function leaveDuringSave(patch: Promise<Response>) {
    const user = userEvent.setup()
    const rendered = renderSignedIn('/drafts/drf_assign', {
      ...sheetStubs({ 'PATCH /api/drafts/drf_assign': () => patch }),
      'GET /api/drafts': () => json(200, { drafts: [assignment] }),
    })
    await user.click(await screen.findByRole('button', { name: 'Изменить' }))
    await user.type(screen.getByRole('textbox', { name: 'Заголовок' }), ' (черновик)')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))
    // A route change while the save is in flight waits for it; it does not ask.
    await user.click(screen.getByRole('link', { name: 'Все черновики' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(rendered.router.state.location.pathname).toBe('/drafts/drf_assign')
    return rendered
  }

  it('goes on with a route change made during a save once the save lands', async () => {
    const patch = deferred()
    const { router } = await leaveDuringSave(patch.promise)
    patch.resolve(json(200, draft({}, { version: 3, title: 'Практика 4. Соединения таблиц (JOIN) (черновик)', content_hash: 'hash-v3' })))
    await waitFor(() => expect(router.state.location.pathname).toBe('/drafts'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('drops a route change made during a save when the save fails', async () => {
    const patch = deferred()
    const { router } = await leaveDuringSave(patch.promise)
    patch.resolve(json(422, apiError('validation_error', 'Сервер не принял правку.')))
    expect(await screen.findByText('Сервер не принял правку.')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(router.state.location.pathname).toBe('/drafts/drf_assign')
    expect(screen.getByRole('textbox', { name: 'Заголовок' })).toHaveValue('Практика 4. Соединения таблиц (JOIN) (черновик)')
  })

  it('prepares a publication from the sheet and confirms it through the shared preview card', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({
        'POST /api/drafts/drf_assign/preview': () => json(200, preview()),
        'POST /api/previews/prv_1/confirm': () => json(200, { publication: publication(), created: true }),
        'GET /api/publications': () => json(200, { publications: [publication()], total: 1 }),
      }),
    )

    await user.click(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    const card = await screen.findByRole('region', { name: 'Предпросмотр публикации' })
    expect(within(card).getByText('Базы данных')).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Подтвердить публикацию' }))

    expect(await within(card).findByText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument()
    const confirms = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/confirm'))
    expect(confirms).toHaveLength(1)
  })

  it('keeps saying the version is outdated when the draft reloads with the newer version', async () => {
    const user = userEvent.setup()
    let version = 2
    renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({
        // The draft changed elsewhere after the preview; every read after the refusal shows version 3.
        'GET /api/drafts/drf_assign': () => json(200, draft({}, { version, content_hash: `hash-v${version}` })),
        'POST /api/drafts/drf_assign/preview': () => json(200, preview()),
        'POST /api/previews/prv_1/confirm': () => {
          version = 3
          return json(
            409,
            apiError('stale_confirmation', 'Подтверждение относится к устаревшей версии черновика. Ничего не опубликовано.', {
              draft_id: 'drf_assign',
              current_version: 3,
              preview_status: 'stale',
            }),
          )
        },
      }),
    )

    await user.click(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    await user.click(await screen.findByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Версия устарела: текст меняли или публикацию отменили')).toBeInTheDocument()
    // The draft reloads in the background (version 3 arrives); the refusal stays on screen.
    expect(await screen.findByText('Версия 3', { selector: '[data-token] *, [data-token]' })).toBeInTheDocument()
    expect(screen.getByText('Версия устарела: текст меняли или публикацию отменили')).toBeInTheDocument()
    expect(screen.queryByText(/Запись в журнале/, notInLiveRegion)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Показать актуальную версию' }))
    expect(await screen.findByRole('button', { name: 'Подготовить публикацию' })).toBeInTheDocument()
    expect(screen.queryByText('Версия устарела: текст меняли или публикацию отменили', notInLiveRegion)).toBeNull()
  })

  it('says a server refusal to prepare, in the server words', async () => {
    const user = userEvent.setup()
    renderSignedIn(
      '/drafts/drf_assign',
      sheetStubs({
        'POST /api/drafts/drf_assign/preview': () => json(422, apiError('deadline_in_past', 'Срок сдачи уже прошёл.')),
      }),
    )

    await user.click(await screen.findByRole('button', { name: 'Подготовить публикацию' }))
    expect(await screen.findByText('Срок сдачи уже прошёл.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('does not offer publication of a review, and says why', async () => {
    renderSignedIn('/drafts/drf_review', {
      'GET /api/drafts/drf_review': () => json(200, feedbackDraft),
      'GET /api/drafts/drf_review/versions': () => json(200, { versions: [feedbackDraft.current] }),
    })

    expect(await screen.findByText('Отзывы на работы не публикуются: отзыв остаётся у преподавателя.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Подготовить публикацию' })).toBeNull()
  })
})

// Leaving the editor, under both orderings a click can have: Testing Library's `act` (React commits
// the router's `proceeding` state before the navigation's microtasks run) and a browser's (the
// navigation finishes before React commits). Each case checks the screen it lands on, that no route
// error page is shown, and that nothing reports an invalid blocker transition, unmount included.
describe.each(['act', 'browser'] as const)('leaving the draft editor (%s scheduling)', scheduling => {
  const run = (steps: () => Promise<void>) => (scheduling === 'browser' ? withBrowserScheduling(steps) : steps())
  const click = async (element: HTMLElement) => {
    if (scheduling === 'browser') nativeClick(element)
    else await userEvent.click(element)
  }

  function renderDraft(path: string, patch?: () => Promise<Response>) {
    return renderSignedIn(path, {
      ...sheetStubs(patch ? { 'PATCH /api/drafts/drf_assign': patch } : {}),
      'GET /api/drafts': () => json(200, { drafts: [assignment] }),
    })
  }

  async function edit() {
    await userEvent.click(await screen.findByRole('button', { name: 'Изменить' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Заголовок' }), ' (черновик)')
  }

  async function expectDraftList() {
    expect(await screen.findByRole('link', { name: 'Практика 4. Соединения таблиц (JOIN)' })).toBeInTheDocument()
    expect(screen.queryByText('На этом экране что-то пошло не так')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  }

  it('«Уйти без сохранения» on a link lands on the list', async () => {
    const errors = collectConsoleErrors()
    const { router, unmount } = renderDraft('/drafts/drf_assign')
    await edit()
    await run(async () => {
      await click(screen.getByRole('link', { name: 'Все черновики' }))
      await click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
      await expectDraftList()
    })
    expect(router.state.location.pathname).toBe('/drafts')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })

  it('«Уйти без сохранения» on browser Back lands on the list', async () => {
    const errors = collectConsoleErrors()
    const { router, unmount } = renderDraft('/drafts')
    await userEvent.click(await screen.findByRole('link', { name: 'Практика 4. Соединения таблиц (JOIN)' }))
    await edit()
    await run(async () => {
      void router.navigate(-1)
      await click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
      await expectDraftList()
    })
    expect(router.state.location.pathname).toBe('/drafts')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })

  it('a link clicked during a save goes on once the save lands, without asking', async () => {
    const errors = collectConsoleErrors()
    const patch = deferred()
    const { router, unmount } = renderDraft('/drafts/drf_assign', () => patch.promise)
    await edit()
    await run(async () => {
      await click(screen.getByRole('button', { name: 'Сохранить' }))
      await click(screen.getByRole('link', { name: 'Все черновики' }))
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(router.state.location.pathname).toBe('/drafts/drf_assign')
      patch.resolve(json(200, draft({}, { version: 3, title: 'Практика 4. Соединения таблиц (JOIN) (черновик)', content_hash: 'hash-v3' })))
      await expectDraftList()
    })
    expect(router.state.location.pathname).toBe('/drafts')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })

  it('a link clicked during a save is dropped when the save fails, and the next link works', async () => {
    const errors = collectConsoleErrors()
    const patch = deferred()
    const { router, unmount } = renderDraft('/drafts/drf_assign', () => patch.promise)
    await edit()
    await run(async () => {
      await click(screen.getByRole('button', { name: 'Сохранить' }))
      await click(screen.getByRole('link', { name: 'Все черновики' }))
      await new Promise(resolve => setTimeout(resolve, 50))
      patch.resolve(json(422, apiError('validation_error', 'Сервер не принял правку.')))
      expect(await screen.findByText('Сервер не принял правку.')).toBeInTheDocument()
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(router.state.location.pathname).toBe('/drafts/drf_assign')
      expect([...router.state.blockers.values()].map(blocker => blocker.state)).not.toContain('blocked')
      // Unsaved and nothing in flight: the next leave asks, and «Уйти без сохранения» goes.
      await click(screen.getByRole('link', { name: 'Все черновики' }))
      await click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
      await expectDraftList()
    })
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })
})
