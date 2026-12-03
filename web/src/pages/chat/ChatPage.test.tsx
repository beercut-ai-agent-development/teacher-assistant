import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import {
  agentReply,
  apiError,
  draft,
  draftVersion,
  feedbackDraft,
  offlineNote,
  publication,
  review,
  section,
} from '../../test/fixtures'
import { findVisibleText } from '../../test/a11y'
import { deferred, json, renderSignedIn, testProfile } from '../../test/render'
import { collectConsoleErrors, nativeClick, withBrowserScheduling } from '../../test/browserScheduling'
import { callsTo, chatBodies, chatWith, composerInput, conversationsStub, historyAfterTurn, sendMessage } from './testKit'

describe('ChatPage', () => {
  it('offers the scenario phrases in an empty conversation and puts a chosen one into the composer', async () => {
    const user = userEvent.setup()
    renderSignedIn('/', conversationsStub)
    await user.click(await screen.findByRole('button', { name: 'Пары сегодня' }))
    await waitFor(() => expect(composerInput()).toHaveTextContent('Что у меня сегодня?'))
  })

  it('shows the line of the turn with the Russian tool names, the statuses and the detail code in a tooltip', async () => {
    const { user } = await chatWith(
      agentReply({
        trace: [
          { tool: 'get_schedule', status: 'ok', detail_code: null, sources: [] },
          { tool: 'search_course', status: 'empty', detail_code: null, sources: [] },
          { tool: 'search_course', status: 'needs_clarification', detail_code: 'course_ambiguous', sources: [] },
          { tool: 'confirm_publication', status: 'invalid', detail_code: 'stale_confirmation', sources: [] },
        ],
      }),
    )
    const line = screen.getByRole('list', { name: 'Что сервер сделал за этот ход' })
    const steps = within(line).getAllByRole('listitem')
    expect(steps.map(step => step.textContent)).toEqual([
      'Расписаниеполучено',
      'Материалыпусто',
      'Материалынужно уточнение',
      'Публикацияотклонена',
    ])
    expect(steps.map(step => step.getAttribute('data-turn-step'))).toEqual(['ok', 'empty', 'needs_clarification', 'invalid'])

    await user.hover(within(steps[3]).getByText('отклонена'))
    expect(await screen.findByText('Код: stale_confirmation')).toBeInTheDocument()
  })

  it('opens the sources of a step in the desk panel', async () => {
    const { user } = await chatWith(agentReply(), {
      'GET /api/sources': (_init, url) =>
        url.includes('praktika-4%23celi') ? json(200, section({ anchor: 'db/praktika-4#celi', section_title: 'Цели' })) : json(200, section()),
    })
    await user.click(screen.getByRole('button', { name: 'Материалы: открыть 2 источника' }))
    const panel = await screen.findByRole('complementary', { name: 'Материалы: источники шага' })
    expect(await within(panel).findByRole('heading', { name: 'Практика 4. Соединения таблиц (JOIN)' })).toBeInTheDocument()
    await user.click(within(panel).getByText('[2] Практика 4. Соединения таблиц (JOIN) — Цели'))
    expect(await within(panel).findByRole('heading', { name: 'Цели' })).toBeInTheDocument()
  })

  it('turns [1] into a button that opens the source fragment in the desk panel', async () => {
    const { user, fetchMock } = await chatWith(agentReply(), { 'GET /api/sources': () => json(200, section()) })
    const citations = screen.getAllByRole('button', { name: 'Источник 1: Практика 4. Соединения таблиц (JOIN)' })
    // The text cites the source twice: in the sentence and in the list of sources.
    expect(citations).toHaveLength(2)
    await user.click(citations[0])
    const panel = await screen.findByRole('complementary', { name: 'Источники ответа' })
    expect(await within(panel).findByText(/Рассчитано на одну пару/)).toBeInTheDocument()
    const sourceCall = fetchMock.mock.calls.find(([url]) => String(url).startsWith('/api/sources'))
    expect(sourceCall?.[0]).toBe('/api/sources?anchor=db%2Fpraktika-4%23intro')
  })

  it('shows the server sentence in the desk panel when the materials are switched off', async () => {
    const { user } = await chatWith(agentReply(), {
      'GET /api/sources': () =>
        json(503, apiError('source_unavailable', 'Материалы курсов сейчас недоступны. Повторите запрос позже.', { source: 'materials' })),
    })
    await user.click(screen.getAllByRole('button', { name: /^Источник 1:/ })[0])
    const panel = await screen.findByRole('complementary', { name: 'Источники ответа' })
    expect(await within(panel).findByText('Материалы курсов сейчас недоступны. Повторите запрос позже.')).toBeInTheDocument()
    expect(within(panel).queryByText(/Фрагмент не загрузился/)).toBeNull()
  })

  it('marks an offline turn with the chip «Без модели» and adds no second sentence', async () => {
    await chatWith(agentReply({ offline: true }))
    const chip = screen.getByText('Без модели').closest('[data-offline]')
    expect(chip).toHaveAttribute('aria-description', 'Ответ собран без языковой модели')
    // The server's own sentence is in the text once.
    expect(screen.getAllByText(offlineNote)).toHaveLength(1)
  })

  it('draws no empty band under a model reply with no steps (small talk)', async () => {
    const { container } = await chatWith(
      agentReply({ text: 'Привет! Чем займёмся?', trace: [], sources: [], offline: false }),
    )
    expect(await screen.findByText('Привет! Чем займёмся?')).toBeInTheDocument()
    expect(container.querySelector('.reload-turn')).toBeNull()
  })

  it('keeps the band for an offline reply with no steps: the chip marks the turn', async () => {
    const { container } = await chatWith(agentReply({ trace: [], offline: true }))
    expect(screen.getByText('Без модели')).toBeInTheDocument()
    expect(container.querySelector('.reload-turn')).not.toBeNull()
  })

  it('shows the banner for llm_unavailable and keeps the cards', async () => {
    await chatWith(
      agentReply({
        status: 'llm_unavailable',
        offline: false,
        draft_id: 'drf_assign',
        files: [{ id: 'file_1', name: 'SQL JOIN, ИС-21.pptx', kind: 'pptx', size: 23123, url: '/api/files/file_1' }],
      }),
      { 'GET /api/drafts/drf_assign': () => json(200, draft()) },
    )
    expect(screen.getByText('Модель не ответила')).toBeInTheDocument()
    expect(screen.queryByText('Без модели')).toBeNull()
    const draftCard = screen.getByRole('group', { name: 'Черновик' })
    expect(await within(draftCard).findByText('Практика 4. Соединения таблиц (JOIN)')).toBeInTheDocument()
    expect(within(draftCard).getByText('Задание, текущая версия 2')).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: 'Файлы' })).getByText('SQL JOIN, ИС-21.pptx')).toBeInTheDocument()
  })

  it('shows a publication recorded by the turn with its record id', async () => {
    await chatWith(agentReply({ publication: publication() }))
    expect(screen.getByText('Опубликовано')).toBeInTheDocument()
    expect(screen.getByText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument()
  })

  it('shows «нужна проверка преподавателя» for a criterion without points, never zero', async () => {
    const { user } = await chatWith(agentReply({ draft_id: 'drf_review', review: review() }), {
      'GET /api/drafts/drf_review': () => json(200, feedbackDraft),
      'GET /api/drafts/drf_review/versions': () => json(200, { versions: [feedbackDraft.current] }),
    })
    const card = screen.getByRole('group', { name: 'Отзыв на работу' })
    const rows = within(card).getAllByRole('row')
    expect(rows.map(row => row.textContent)).toEqual([
      'КритерийБаллы',
      'INNER JOIN3 из 3',
      'LEFT JOIN0 из 3',
      'Сравнение результатовнужна проверка преподавателя',
    ])
    expect(within(card).getByText('Предложено баллов: 3 из 10')).toBeInTheDocument()
    // The review's draft is opened with the criteria, not as a separate draft card.
    expect(screen.queryByRole('group', { name: 'Черновик' })).toBeNull()
    await user.click(within(card).getByRole('button', { name: 'Открыть отзыв' }))
    const panel = await screen.findByRole('complementary', { name: 'Отзыв на работу' })
    expect(within(panel).getByText('Начните запрос с customers и присоедините orders через LEFT JOIN.')).toBeInTheDocument()
    expect(await within(panel).findByRole('heading', { name: 'Отзыв: practice4-partial.sql' })).toBeInTheDocument()
  })

  it('answers the format conflict with «Первое» in one click', async () => {
    const text = [
      'В материалах курса два разных требования к формату сдачи:',
      '[1] Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи: Сдайте практику 4 одним PDF-файлом practice4.pdf.',
      '[2] Практика 4. Соединения таблиц (JOIN) — Формат сдачи: Один SQL-файл practice4.sql с двумя запросами.',
      'Какое считать действующим? Ответьте «первое» или «второе», и я продолжу.',
      '',
      offlineNote,
    ].join('\n')
    const sources = [
      { anchor: 'db/praktika-4-format-pdf#dopolnenie-k-praktike-4-format-sdachi', title: 'Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи' },
      { anchor: 'db/praktika-4#format-sdachi', title: 'Практика 4. Соединения таблиц (JOIN) — Формат сдачи' },
    ]
    const { user, fetchMock } = await chatWith(agentReply({ text, sources }), {}, 'В каком формате сдавать практику 4 по базам данных?')
    // Both requirements are citations that open in the desk panel.
    expect(screen.getByRole('button', { name: /^Источник 1: Дополнение к практике 4/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Источник 2: Практика 4/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Первое' }))
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(2))
    expect(chatBodies(fetchMock)[1]).toMatchObject({ text: 'Первое', conversation_id: 'cnv_1' })
  })

  it('offers the teacher’s courses for a course clarification', async () => {
    const { user, fetchMock } = await chatWith(
      agentReply({
        text: `Запрос подходит к нескольким курсам: «Анализ данных», «Базы данных». Назовите курс, и я продолжу.\n\n${offlineNote}`,
        trace: [{ tool: 'search_course', status: 'needs_clarification', detail_code: 'course_ambiguous', sources: [] }],
        sources: [],
      }),
    )
    const group = screen.getByRole('group', { name: 'Быстрый ответ' })
    expect(within(group).getAllByRole('button').map(b => b.textContent)).toEqual(testProfile.courses.map(c => c.title))
    await user.click(within(group).getByRole('button', { name: 'Анализ данных' }))
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(2))
    expect(chatBodies(fetchMock)[1]).toMatchObject({ text: 'Анализ данных' })
  })

  it('refreshes the model usage, the conversations and the stored messages after a turn', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/', {
      ...conversationsStub,
      ...historyAfterTurn(),
      'POST /api/chat': () => json(200, agentReply()),
    })
    await waitFor(() => expect(callsTo(fetchMock, '/api/model/usage')).toBe(1))
    await waitFor(() => expect(callsTo(fetchMock, '/api/conversations')).toBe(1))
    await sendMessage(user, 'Что сдавать по JOIN?')
    await screen.findByRole('list', { name: 'Что сервер сделал за этот ход' })
    await waitFor(() => expect(callsTo(fetchMock, '/api/model/usage')).toBe(2))
    await waitFor(() => expect(callsTo(fetchMock, '/api/conversations')).toBe(2))
    expect(callsTo(fetchMock, '/api/conversations/cnv_1/messages')).toBeGreaterThanOrEqual(1)
  })

  it('renders a stored conversation from its history, text only', async () => {
    renderSignedIn('/c/cnv_7', {
      'GET /api/conversations': () =>
        json(200, { conversations: [{ id: 'cnv_7', created_at: '2026-12-02T08:00:00+09:00', title: 'Что сдавать по JOIN?', messages: 2 }] }),
      'GET /api/conversations/cnv_7/messages': () =>
        json(200, {
          messages: [
            { role: 'user', content: 'Что сдавать по JOIN?', created_at: '2026-12-02T08:00:00+09:00' },
            { role: 'assistant', content: 'Один SQL-файл `practice4.sql`. [1]\n\nИсточники:\n[1] Практика 4', created_at: '2026-12-02T08:00:00+09:00' },
          ],
        }),
    })
    expect(await screen.findByText('Один SQL-файл', { exact: false })).toBeInTheDocument()
    expect(screen.getAllByText('Что сдавать по JOIN?').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('practice4.sql').tagName).toBe('CODE')
    // The history has no sources and no trace: no citation buttons, no line of the turn, no cards.
    expect(screen.queryByRole('button', { name: /^Источник 1/ })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Что сервер сделал за этот ход' })).toBeNull()
    // Below 1280 px the earlier conversations open in a drawer, the open one marked.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Разговоры' }))
    const list = await screen.findByRole('navigation', { name: 'Разговоры' })
    expect(within(list).getByRole('link', { name: /Что сдавать по JOIN\?/ })).toHaveAttribute('aria-current', 'true')
  })

  it('uploads an attached work, sends its id with that message only', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/', {
      ...conversationsStub,
      ...historyAfterTurn('Проверь работу по практике 4'),
      'POST /api/submissions': () =>
        json(201, { id: 'sub_new', name: 'submission.sql', size: 30, created_at: '2026-12-02T08:00:00+09:00' }),
      'POST /api/chat': () => json(200, agentReply()),
    })
    await user.click(await screen.findByRole('button', { name: 'Прикрепить работу' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('tab', { name: 'Вставить текст' }))
    await user.type(within(dialog).getByLabelText('Текст работы'), 'SELECT * FROM orders;')
    await user.click(within(dialog).getByRole('button', { name: 'Прикрепить' }))
    expect(await screen.findByText('submission.sql')).toBeInTheDocument()

    await sendMessage(user, 'Проверь работу по практике 4')
    await screen.findByRole('list', { name: 'Что сервер сделал за этот ход' })
    expect(chatBodies(fetchMock)[0]).toMatchObject({ text: 'Проверь работу по практике 4', submission_id: 'sub_new' })
    // The chip went with the message; the next message carries no work.
    expect(screen.queryByRole('button', { name: /Удалить|Remove/ })).toBeNull()
    await sendMessage(user, 'Спасибо')
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(2))
    expect(chatBodies(fetchMock)[1]).not.toHaveProperty('submission_id')
  })

  it('attaches the work «Проверить» sent from «Работы»', async () => {
    const user = userEvent.setup()
    const rendered = renderSignedIn('/submissions', {
      ...conversationsStub,
      'GET /api/submissions': () =>
        json(200, { submissions: [{ id: 'sub_90db46913103', name: 'practice4-partial.sql', size: 117, created_at: '2026-12-02T08:00:00+09:00' }] }),
      'GET /api/submissions/sub_90db46913103': () =>
        json(200, { id: 'sub_90db46913103', name: 'practice4-partial.sql', size: 117, created_at: '2026-12-02T08:00:00+09:00', text: 'SELECT 1;' }),
      ...historyAfterTurn('Проверь'),
      'POST /api/chat': () => json(200, agentReply()),
    })
    await user.click(await screen.findByRole('button', { name: 'Проверить practice4-partial.sql' }))
    expect(await screen.findByText('practice4-partial.sql')).toBeInTheDocument()
    await sendMessage(user, 'Проверь')
    await waitFor(() => expect(chatBodies(rendered.fetchMock)).toHaveLength(1))
    expect(chatBodies(rendered.fetchMock)[0]).toMatchObject({ submission_id: 'sub_90db46913103' })
  })

  it('keeps the composer text while a turn runs and does not send a second message', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    const { fetchMock } = renderSignedIn('/', {
      ...conversationsStub,
      ...historyAfterTurn(),
      'POST /api/chat': () => pending.promise,
    })
    await sendMessage(user, 'Что сдавать по JOIN?')
    expect(await findVisibleText('Составляю ответ…')).toBeInTheDocument()
    await user.click(composerInput())
    await user.keyboard('Курс Базы данных{Enter}')
    expect(chatBodies(fetchMock)).toHaveLength(1)
    expect(composerInput()).toHaveTextContent('Курс Базы данных')
    pending.resolve(json(200, agentReply()))
    await screen.findByRole('list', { name: 'Что сервер сделал за этот ход' })
    expect(composerInput()).toHaveTextContent('Курс Базы данных')
  })

  it('returns to sign-in on a 401 during a turn and keeps the text for the next sign-in', async () => {
    const user = userEvent.setup()
    renderSignedIn('/', {
      ...conversationsStub,
      'POST /api/chat': () => json(401, apiError('unauthorized', 'Сессия истекла.')),
      'POST /api/auth/demo-login': () => json(200, { token: 'new-token', ...testProfile }),
    })
    await sendMessage(user, 'Подготовь задание по JOIN для ИС-21')
    await user.click(await screen.findByRole('button', { name: 'Войти' }))
    await waitFor(() => expect(composerInput()).toHaveTextContent('Подготовь задание по JOIN для ИС-21'))
  })

  it('asks before the desk panel drops unsaved edits of a draft', async () => {
    const { user } = await chatWith(agentReply({ draft_id: 'drf_assign' }), {
      'GET /api/drafts/drf_assign': () => json(200, draft()),
      'GET /api/drafts/drf_assign/versions': () => json(200, { versions: [draftVersion()] }),
      'GET /api/sources': () => json(200, section()),
    })
    await user.click(await screen.findByRole('button', { name: 'Открыть' }))
    const panel = await screen.findByRole('complementary', { name: 'Черновик' })
    await user.click(await within(panel).findByRole('button', { name: 'Изменить' }))
    await user.type(within(panel).getByLabelText(/Заголовок/), ' (правка)')

    // Another item for the panel: the question comes first, and «Остаться» keeps the edit.
    await user.click(screen.getAllByRole('button', { name: /^Источник 1:/ })[0])
    const question = await screen.findByRole('alertdialog', { name: 'Уйти без сохранения?' })
    await user.click(within(question).getByRole('button', { name: 'Остаться' }))
    expect(within(screen.getByRole('complementary', { name: 'Черновик' })).getByLabelText(/Заголовок/)).toHaveValue(
      'Практика 4. Соединения таблиц (JOIN) (правка)',
    )

    // Closing the panel asks too; «Уйти без сохранения» closes it.
    await user.click(screen.getByRole('button', { name: 'Закрыть панель' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Черновик' })).toBeNull())
  })

  async function editDraftInPanel(patch: Promise<Response>) {
    const result = await chatWith(agentReply({ draft_id: 'drf_assign' }), {
      'GET /api/drafts/drf_assign': () => json(200, draft()),
      'GET /api/drafts/drf_assign/versions': () => json(200, { versions: [draftVersion()] }),
      'PATCH /api/drafts/drf_assign': () => patch,
    })
    const { user } = result
    await user.click(await screen.findByRole('button', { name: 'Открыть' }))
    const panel = await screen.findByRole('complementary', { name: 'Черновик' })
    await user.click(await within(panel).findByRole('button', { name: 'Изменить' }))
    await user.type(within(panel).getByLabelText(/Заголовок/), ' (правка)')
    await user.click(within(panel).getByRole('button', { name: 'Сохранить' }))
    return { ...result, panel }
  }

  it('closes the desk panel after a save in flight lands, without asking', async () => {
    const patch = deferred()
    const { user, fetchMock } = await editDraftInPanel(patch.promise)

    // «Закрыть панель» while the save is in flight: no question, the panel waits for the save.
    await user.click(screen.getByRole('button', { name: 'Закрыть панель' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Черновик' })).toBeInTheDocument()

    patch.resolve(json(200, draft({}, { version: 3, title: 'Практика 4. Соединения таблиц (JOIN) (правка)', content_hash: 'hash-v3' })))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Черновик' })).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
    expect(patches.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ title: 'Практика 4. Соединения таблиц (JOIN) (правка)' }])
  })

  it('keeps the desk panel open when the save in flight fails, and asks on the next close', async () => {
    const patch = deferred()
    const { user, panel } = await editDraftInPanel(patch.promise)

    await user.click(screen.getByRole('button', { name: 'Закрыть панель' }))
    patch.resolve(json(422, apiError('validation_error', 'Сервер не принял правку.')))
    expect(await within(panel).findByText('Сервер не принял правку.')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Черновик' })).toBeInTheDocument()
    expect(within(panel).getByLabelText(/Заголовок/)).toHaveValue('Практика 4. Соединения таблиц (JOIN) (правка)')

    // The edit is unsaved and nothing is in flight: closing asks, as before.
    await user.click(screen.getByRole('button', { name: 'Закрыть панель' }))
    expect(await screen.findByRole('alertdialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument()
  })
})

// A navigation link with unsaved edits in the desk panel: the editor's own route guard asks.
// Under both orderings a click can have (Testing Library's `act`, and a browser's, where the
// router's navigation finishes before React commits).
describe.each(['act', 'browser'] as const)('ChatPage: leaving with the desk editor open (%s scheduling)', scheduling => {
  const run = (steps: () => Promise<void>) => (scheduling === 'browser' ? withBrowserScheduling(steps) : steps())
  const click = async (element: HTMLElement) => {
    if (scheduling === 'browser') nativeClick(element)
    else await userEvent.click(element)
  }

  async function openEditedDraft(patch?: () => Promise<Response>) {
    const result = await chatWith(agentReply({ draft_id: 'drf_assign' }), {
      'GET /api/drafts/drf_assign': () => json(200, draft()),
      'GET /api/drafts/drf_assign/versions': () => json(200, { versions: [draftVersion()] }),
      'GET /api/drafts': () => json(200, { drafts: [draft()] }),
      ...(patch ? { 'PATCH /api/drafts/drf_assign': patch } : {}),
    })
    const { user } = result
    await user.click(await screen.findByRole('button', { name: 'Открыть' }))
    const panel = await screen.findByRole('complementary', { name: 'Черновик' })
    await user.click(await within(panel).findByRole('button', { name: 'Изменить' }))
    await user.type(within(panel).getByLabelText(/Заголовок/), ' (правка)')
    return { ...result, panel }
  }

  async function expectDraftList() {
    expect(await screen.findByRole('link', { name: 'Практика 4. Соединения таблиц (JOIN)' })).toBeInTheDocument()
    expect(screen.queryByText('На этом экране что-то пошло не так')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  }

  it('«Уйти без сохранения» on a navigation link lands on its screen', async () => {
    const errors = collectConsoleErrors()
    const { router, unmount } = await openEditedDraft()
    await run(async () => {
      await click(screen.getByRole('link', { name: 'Черновики' }))
      await click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Уйти без сохранения' }))
      await expectDraftList()
    })
    expect(router.state.location.pathname).toBe('/drafts')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })

  it('a panel close and a navigation link during one save: the navigation happens once it lands, nothing is left open', async () => {
    const errors = collectConsoleErrors()
    const patch = deferred()
    const { router, unmount, panel } = await openEditedDraft(() => patch.promise)
    const conversation = router.state.location.pathname
    await run(async () => {
      await click(within(panel).getByRole('button', { name: 'Сохранить' }))
      // Held by the page's desk guard, then by the editor's route guard.
      await click(screen.getByRole('button', { name: 'Закрыть панель' }))
      await click(screen.getByRole('link', { name: 'Черновики' }))
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(router.state.location.pathname).toBe(conversation)
      patch.resolve(json(200, draft({}, { version: 3, title: 'Практика 4. Соединения таблиц (JOIN) (правка)', content_hash: 'hash-v3' })))
      await expectDraftList()
    })
    expect(router.state.location.pathname).toBe('/drafts')
    expect([...router.state.blockers.values()].map(blocker => blocker.state)).not.toContain('blocked')
    unmount()
    expect(errors.filter(error => /Invalid blocker/.test(error))).toEqual([])
  })
})
