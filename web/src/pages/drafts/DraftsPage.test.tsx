import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { apiError, draft, draftVersion, feedbackDraft, preview, publication } from '../../test/fixtures'
import { json, renderSignedIn, testProfile } from '../../test/render'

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

    expect(await screen.findByText('Сохранено, версия 3')).toBeInTheDocument()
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

    expect(await screen.findByText('Сохранено, версия 3')).toBeInTheDocument()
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
    expect(screen.queryByText(/Сохранено/)).toBeNull()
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

    await user.click(screen.getByRole('button', { name: 'Вернуться к текущей' }))
    expect(await screen.findByRole('button', { name: 'Изменить' })).toBeInTheDocument()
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
    expect(screen.queryByText(/Запись в журнале/)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Показать актуальную версию' }))
    expect(await screen.findByRole('button', { name: 'Подготовить публикацию' })).toBeInTheDocument()
    expect(screen.queryByText('Версия устарела: текст меняли или публикацию отменили')).toBeNull()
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
