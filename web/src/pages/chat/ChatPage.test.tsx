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
  preview,
  publication,
  review,
  section,
} from '../../test/fixtures'
import { findVisibleText, queryVisibleText } from '../../test/a11y'
import { deferred, json, renderSignedIn, stubApi, testProfile, type Handler } from '../../test/render'

const conversationsStub: Record<string, Handler> = {
  'GET /api/conversations': () => json(200, { conversations: [] }),
}

/** After the first reply the page moves to /c/cnv_1 and reads its stored messages. */
const historyAfterTurn = (text = 'Что сдавать по JOIN?'): Record<string, Handler> => ({
  'GET /api/conversations/cnv_1/messages': () =>
    json(200, {
      messages: [
        { role: 'user', content: text, created_at: '2026-12-02T08:00:00+09:00' },
        { role: 'assistant', content: 'текст', created_at: '2026-12-02T08:00:00+09:00' },
      ],
    }),
})

const chatBodies = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls
    .filter(([url, init]) => url === '/api/chat' && init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)

const callsTo = (fetchMock: ReturnType<typeof stubApi>, path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).split('?')[0] === path).length

const composerInput = () => screen.getByRole('textbox', { name: 'Сообщение помощнику' })

async function sendMessage(user: ReturnType<typeof userEvent.setup>, text: string) {
  const input = await screen.findByRole('textbox', { name: 'Сообщение помощнику' })
  await user.click(input)
  await user.keyboard(text)
  await user.keyboard('{Enter}')
}

/** Renders the chat at `/`, answers the first message with `reply`, and waits for it. */
async function chatWith(reply: ReturnType<typeof agentReply>, stubs: Record<string, Handler> = {}, text = 'Что сдавать по JOIN?') {
  const user = userEvent.setup()
  const rendered = renderSignedIn('/', {
    ...conversationsStub,
    ...historyAfterTurn(text),
    'POST /api/chat': () => json(200, reply),
    ...stubs,
  })
  await sendMessage(user, text)
  await screen.findByRole('list', { name: 'Что сервер сделал за этот ход' })
  return { user, ...rendered }
}

describe('ChatPage', () => {
  it('offers the scenario phrases in an empty conversation and puts a chosen one into the composer', async () => {
    const user = userEvent.setup()
    renderSignedIn('/', conversationsStub)
    await user.click(await screen.findByRole('button', { name: 'Подставить: Что у меня сегодня?' }))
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
      'Расписаниевыполнено',
      'Материалыпусто',
      'Материалынужно уточнение',
      'Публикацияотклонено',
    ])
    expect(steps.map(step => step.getAttribute('data-turn-step'))).toEqual(['ok', 'empty', 'needs_clarification', 'invalid'])

    await user.hover(within(steps[3]).getByText('отклонено'))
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
    const citations = screen.getAllByRole('button', { name: '[1]' })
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
    await user.click(screen.getAllByRole('button', { name: '[1]' })[0])
    const panel = await screen.findByRole('complementary', { name: 'Источники ответа' })
    expect(await within(panel).findByText('Материалы курсов сейчас недоступны. Повторите запрос позже.')).toBeInTheDocument()
    expect(within(panel).queryByText(/Фрагмент не загрузился/)).toBeNull()
  })

  it('shows the offline note when the reply says offline', async () => {
    await chatWith(agentReply({ offline: true }))
    expect(screen.getByText('Офлайн-режим: ответ собран без языковой модели.')).toBeInTheDocument()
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
    expect(screen.queryByText('Офлайн-режим: ответ собран без языковой модели.')).toBeNull()
    const draftCard = screen.getByRole('group', { name: 'Черновик' })
    expect(await within(draftCard).findByText('Практика 4. Соединения таблиц (JOIN)')).toBeInTheDocument()
    expect(within(draftCard).getByText('Задание, текущая версия 2')).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: 'Файлы' })).getByText('SQL JOIN, ИС-21.pptx')).toBeInTheDocument()
  })

  it('confirms the preview card once on a double click and shows «Опубликовано» with the record id', async () => {
    const pending = deferred()
    const { user, fetchMock } = await chatWith(agentReply({ draft_id: 'drf_assign', preview: preview() }), {
      'GET /api/drafts/drf_assign': () => json(200, draft()),
      'POST /api/previews/prv_1/confirm': () => pending.promise,
      'GET /api/publications': () => json(200, { publications: [], total: 0 }),
      'GET /api/drafts': () => json(200, { drafts: [] }),
    })
    const button = screen.getByRole('button', { name: 'Подтвердить публикацию' })
    await user.dblClick(button)
    expect(callsTo(fetchMock, '/api/previews/prv_1/confirm')).toBe(1)
    expect(button).toHaveAttribute('aria-busy', 'true')
    pending.resolve(json(200, { publication: publication(), created: true }))
    expect(await findVisibleText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument()
    expect(screen.getByText('Опубликовано', { selector: '[data-result] *' })).toBeInTheDocument()
    expect(callsTo(fetchMock, '/api/previews/prv_1/confirm')).toBe(1)
  })

  it('says the version is outdated after 409 stale_confirmation and never shows «Опубликовано»', async () => {
    const { user } = await chatWith(agentReply({ draft_id: 'drf_assign', preview: preview() }), {
      'GET /api/drafts/drf_assign': () => json(200, draft({}, { version: 3 })),
      'GET /api/drafts/drf_assign/versions': () => json(200, { versions: [draftVersion({ version: 3 }), draftVersion()] }),
      'POST /api/previews/prv_1/confirm': () =>
        json(409, apiError('stale_confirmation', 'Подтверждение относится к устаревшей версии.', { draft_id: 'drf_assign', current_version: 3 })),
      'GET /api/publications': () => json(200, { publications: [], total: 0 }),
      'GET /api/drafts': () => json(200, { drafts: [] }),
    })
    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await findVisibleText('Версия устарела: текст меняли или публикацию отменили')).toBeInTheDocument()
    expect(screen.queryByText('Опубликовано', { selector: '[data-result] *' })).toBeNull()
    expect(queryVisibleText(/Запись в журнале/)).toBeNull()
    // «Показать актуальную версию» opens the current draft in the desk panel.
    await user.click(screen.getByRole('button', { name: 'Показать актуальную версию' }))
    const panel = await screen.findByRole('complementary', { name: 'Черновик' })
    expect(await within(panel).findByText('Версия 3', { selector: '[data-token="version"] *' })).toBeInTheDocument()
  })

  it('says the version is already published when the server answers created: false', async () => {
    const { user } = await chatWith(agentReply({ preview: preview() }), {
      'POST /api/previews/prv_1/confirm': () => json(200, { publication: publication(), created: false }),
      'GET /api/publications': () => json(200, { publications: [publication()], total: 1 }),
      'GET /api/drafts': () => json(200, { drafts: [] }),
    })
    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Эта версия уже опубликована', { selector: '[data-result] *' })).toBeInTheDocument()
    expect(screen.queryByText('Опубликовано', { selector: '[data-result] *' })).toBeNull()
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
    expect(screen.getByRole('button', { name: '[1]' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '[2]' })).toBeInTheDocument()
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
    expect(screen.queryByRole('button', { name: '[1]' })).toBeNull()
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
    expect(await screen.findByText('Составляю ответ…')).toBeInTheDocument()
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
    await user.click(screen.getAllByRole('button', { name: '[1]' })[0])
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
})
