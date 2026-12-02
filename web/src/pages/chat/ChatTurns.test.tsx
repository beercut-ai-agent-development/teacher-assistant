// Sending, routing, focus and the parts of a reply around the line of the turn.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { agentReply, apiError, draft, offlineNote, preview } from '../../test/fixtures'
import { findVisibleText, queryVisibleText } from '../../test/a11y'
import { deferred, json, renderSignedIn, testProfile, type Handler } from '../../test/render'
import { chatBodies, chatWith, composerInput, conversationsStub, historyAfterTurn, sendMessage } from './testKit'

const conflictText = [
  'В материалах курса два разных требования к формату сдачи:',
  '[1] Дополнение к практике 4 — Формат сдачи: PDF.',
  '[2] Практика 4. Соединения таблиц (JOIN) — Формат сдачи: SQL.',
  'Какое считать действующим? Ответьте «первое» или «второе», и я продолжу.',
  '',
  offlineNote,
].join('\n')
const conflictSources = [
  { anchor: 'db/praktika-4-format-pdf#format', title: 'Дополнение к практике 4 — Формат сдачи' },
  { anchor: 'db/praktika-4#format-sdachi', title: 'Практика 4. Соединения таблиц (JOIN) — Формат сдачи' },
]

describe('sending', () => {
  it('a quick reply leaves the typed text and the attached work in the composer and focuses it', async () => {
    const { user, fetchMock } = await chatWith(agentReply({ text: conflictText, sources: conflictSources }), {
      'POST /api/submissions': () => json(201, { id: 'sub_new', name: 'ivanov.sql', size: 30, created_at: '2026-12-02T08:00:00+09:00' }),
    })
    await user.click(screen.getByRole('button', { name: 'Прикрепить работу' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('tab', { name: 'Вставить текст' }))
    await user.type(within(dialog).getByLabelText('Текст работы'), 'SELECT 1;')
    await user.click(within(dialog).getByRole('button', { name: 'Прикрепить' }))
    await screen.findByText('ivanov.sql')
    await user.click(await screen.findByRole('textbox', { name: 'Сообщение помощнику' }))
    await user.keyboard('Черновик вопроса')

    await user.click(screen.getByRole('button', { name: 'Второе' }))
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(2))
    expect(chatBodies(fetchMock)[1]).toMatchObject({ text: 'Второе' })
    expect(chatBodies(fetchMock)[1]).not.toHaveProperty('submission_id')
    await waitFor(() => expect(composerInput()).toHaveFocus())
    expect(composerInput()).toHaveTextContent('Черновик вопроса')
    expect(screen.getByText('ivanov.sql')).toBeInTheDocument()
  })

  it('sends once on a very fast double click of a quick reply', async () => {
    const { user, fetchMock } = await chatWith(agentReply({ text: conflictText, sources: conflictSources }))
    await user.dblClick(screen.getByRole('button', { name: 'Первое' }))
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(2))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(chatBodies(fetchMock)).toHaveLength(2)
  })

  it('sends the chosen presentation template', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/', { ...conversationsStub, ...historyAfterTurn(), 'POST /api/chat': () => json(200, agentReply()) })
    await user.click(await screen.findByRole('combobox', { name: 'Шаблон слайдов' }))
    await user.click(await screen.findByRole('option', { name: /Тёмный/ }))
    expect(screen.getByRole('combobox', { name: 'Шаблон слайдов' })).toHaveTextContent('Слайды: Тёмный')
    await sendMessage(user, 'Сделай слайды по JOIN для ИС-21')
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(1))
    expect(chatBodies(fetchMock)[0]).toMatchObject({ presentation_template: 'midnight' })
  })

  it('puts the text back and says so when a turn fails without a 401', async () => {
    const user = userEvent.setup()
    renderSignedIn('/', {
      ...conversationsStub,
      'POST /api/chat': () => json(500, apiError('internal_error', 'Сервер не смог выполнить запрос.')),
    })
    await sendMessage(user, 'Что у меня сегодня?')
    expect(await screen.findByText(/Ответ не получен\. Сервер не смог выполнить запрос\. Текст сообщения вернулся в поле ввода\./)).toBeInTheDocument()
    expect(composerInput()).toHaveTextContent('Что у меня сегодня?')
  })

  it('the first message keeps the composer focused, never shows the landing again or loading rows over the reply', async () => {
    const user = userEvent.setup()
    const reply = deferred()
    const history = deferred()
    renderSignedIn('/', {
      ...conversationsStub,
      'POST /api/chat': () => reply.promise,
      'GET /api/conversations/cnv_1/messages': () => history.promise,
    })
    await sendMessage(user, 'Что сдавать по JOIN?')
    await findVisibleText('Составляю ответ…')
    expect(screen.queryByRole('heading', { name: 'Чем помочь сегодня?' })).toBeNull()
    reply.resolve(json(200, agentReply()))
    // The history of the new conversation is still being read: the reply is shown, not loading rows.
    await screen.findByRole('list', { name: 'Что сервер сделал за этот ход' })
    expect(screen.queryByRole('status', { name: 'Загружаю разговор' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Чем помочь сегодня?' })).toBeNull()
    await waitFor(() => expect(composerInput()).toHaveFocus())
    history.resolve(json(200, { messages: [] }))
  })

  it('a late reply does not take the teacher away from the conversation they opened meanwhile', async () => {
    const user = userEvent.setup()
    const reply = deferred()
    const { router } = renderSignedIn('/', {
      ...conversationsStub,
      'POST /api/chat': () => reply.promise,
      'GET /api/conversations/cnv_9/messages': () => json(200, { messages: [] }),
    })
    await sendMessage(user, 'Что сдавать по JOIN?')
    await findVisibleText('Составляю ответ…')
    await router.navigate('/c/cnv_9')
    // The other conversation is on view (the message in flight belongs to the new one).
    await waitFor(() => expect(queryVisibleText('Составляю ответ…')).toBeNull())
    reply.resolve(json(200, agentReply()))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(router.state.location.pathname).toBe('/c/cnv_9')
  })

  it('sends in another conversation while the first reply is pending', async () => {
    const user = userEvent.setup()
    const first = deferred()
    const { router, fetchMock } = renderSignedIn('/c/cnv_1', {
      ...conversationsStub,
      'GET /api/conversations/cnv_1/messages': () => json(200, { messages: [] }),
      'GET /api/conversations/cnv_9/messages': () => json(200, { messages: [] }),
      'POST /api/chat': init => JSON.parse(String(init?.body)).conversation_id === 'cnv_1'
        ? first.promise
        : json(200, agentReply({ conversation_id: 'cnv_9', text: 'Ответ во втором разговоре' })),
    })
    await sendMessage(user, 'Первый вопрос')
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(1))
    await act(() => router.navigate('/c/cnv_9'))
    await waitFor(() => expect(queryVisibleText('Составляю ответ…')).toBeNull())
    await sendMessage(user, 'Второй вопрос')
    await waitFor(() => expect(chatBodies(fetchMock)).toHaveLength(2))
    await screen.findByText('Ответ во втором разговоре')
    expect(chatBodies(fetchMock)).toMatchObject([
      { conversation_id: 'cnv_1', text: 'Первый вопрос' },
      { conversation_id: 'cnv_9', text: 'Второй вопрос' },
    ])
    first.resolve(json(200, agentReply({ conversation_id: 'cnv_1' })))
    expect(router.state.location.pathname).toBe('/c/cnv_9')
  })

  it('keeps the transcript when a refresh of the history fails, and says so quietly', async () => {
    let reads = 0
    const { user } = await chatWith(agentReply(), {
      'GET /api/conversations/cnv_1/messages': () => {
        reads += 1
        return reads === 1
          ? json(200, { messages: [] })
          : json(500, apiError('internal_error', 'Сервер не смог выполнить запрос.'))
      },
    })
    await sendMessage(user, 'Курс Базы данных')
    expect(await screen.findByText(/Разговор не обновился: Сервер не смог выполнить запрос\./)).toBeInTheDocument()
    expect(screen.queryByText('Разговор не загрузился')).toBeNull()
    expect(screen.getAllByRole('list', { name: 'Что сервер сделал за этот ход' })).toHaveLength(2)
  })

  it('opens the new conversation when its reply arrives after the teacher left the chat and came back', async () => {
    const user = userEvent.setup()
    const reply = deferred()
    const { router } = renderSignedIn('/', {
      ...conversationsStub,
      ...historyAfterTurn(),
      'POST /api/chat': () => reply.promise,
      'GET /api/drafts': () => json(200, { drafts: [] }),
    })
    await sendMessage(user, 'Что сдавать по JOIN?')
    await findVisibleText('Составляю ответ…')
    await user.click(screen.getByRole('link', { name: 'Черновики' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/drafts'))
    await user.click(screen.getByRole('link', { name: 'Чат' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    reply.resolve(json(200, agentReply()))
    await waitFor(() => expect(router.state.location.pathname).toBe('/c/cnv_1'))
    expect(await screen.findByRole('list', { name: 'Что сервер сделал за этот ход' })).toBeInTheDocument()
  })

  it('does not show a turn in flight to the next teacher, nor write its late reply', async () => {
    const user = userEvent.setup()
    const reply = deferred()
    renderSignedIn('/', {
      ...conversationsStub,
      'POST /api/chat': () => reply.promise,
      'POST /api/auth/demo-login': () =>
        json(200, { token: 'other', teacher: { id: 'teacher-guest', name: 'Гость' }, courses: testProfile.courses }),
    })
    await sendMessage(user, 'Что сдавать по JOIN?')
    await findVisibleText('Составляю ответ…')
    await user.click(screen.getByRole('button', { name: /Демо-преподаватель/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Выйти' }))
    await user.click(await screen.findByRole('checkbox', { name: /Гость/ }))
    await user.click(screen.getByRole('button', { name: 'Войти' }))
    expect(await screen.findByRole('heading', { name: 'Чем помочь сегодня?' })).toBeInTheDocument()
    expect(queryVisibleText('Составляю ответ…')).toBeNull()
    reply.resolve(json(200, agentReply()))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('list', { name: 'Что сервер сделал за этот ход' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Чем помочь сегодня?' })).toBeInTheDocument()
  })
})

describe('the parts of a reply', () => {
  it('shows the time_limit banner and keeps what the turn did', async () => {
    await chatWith(agentReply({ status: 'time_limit' }))
    expect(screen.getByText('Ход остановлен по времени')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Что сервер сделал за этот ход' })).toBeInTheDocument()
  })

  it('leaves a [n] with no matching source as plain text', async () => {
    await chatWith(agentReply({ text: 'См. [1] и [7].', sources: [{ anchor: 'db/praktika-4#intro', title: 'Практика 4' }] }))
    expect(screen.getByRole('button', { name: 'Источник 1: Практика 4' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Источник 7/ })).toBeNull()
    expect(screen.getByText(/и \[7\]\./)).toBeInTheDocument()
  })

  it('keeps a [n] inside backticks as code', async () => {
    await chatWith(agentReply({ text: 'Пример `arr[1]` и источник [1].', sources: [{ anchor: 'db/praktika-4#intro', title: 'Практика 4' }] }))
    expect(screen.getAllByRole('button', { name: /^Источник 1/ })).toHaveLength(1)
    expect(screen.getByText('arr[1]').tagName).toBe('CODE')
  })

  it('does not repeat the preview’s body in the text when it is there word for word', async () => {
    const body = preview().body
    await chatWith(
      agentReply({ text: `Предпросмотр публикации:\nТекст:\n${body}\n\nНичего не опубликовано.`, preview: preview(), trace: [] }),
      { 'GET /api/previews/prv_1': () => json(200, preview()), 'GET /api/drafts/drf_assign': () => json(200, draft()) },
    )
    await screen.findByRole('region', { name: 'Предпросмотр публикации' })
    // The body's first line is on the card's sheet only, not in the reply's text too.
    expect(screen.getAllByText('Напишите два запроса к базе', { exact: false })).toHaveLength(1)
    expect(screen.getByText('Ничего не опубликовано.')).toBeInTheDocument()
  })

  it('leaves the text as it is when the preview’s body is not in it word for word', async () => {
    await chatWith(
      agentReply({ text: 'Предпросмотр готов. Напишите два запроса к базе — так начинается задание.', preview: preview(), trace: [] }),
      { 'GET /api/previews/prv_1': () => json(200, preview()), 'GET /api/drafts/drf_assign': () => json(200, draft()) },
    )
    await screen.findByRole('region', { name: 'Предпросмотр публикации' })
    expect(screen.getByText('Предпросмотр готов. Напишите два запроса к базе — так начинается задание.')).toBeInTheDocument()
  })

  it('shows one card per draft of the turn, in order, without the review’s own draft', async () => {
    const { user } = await chatWith(
      agentReply({
        draft_id: 'drf_assign',
        drafts: [
          { id: 'drf_plan', kind: 'lesson_plan', title: 'План занятия: SQL JOIN', version: 1 },
          { id: 'drf_assign', kind: 'assignment', title: 'Практика 4. Соединения таблиц (JOIN)', version: 1 },
        ],
      }),
      {
        'GET /api/drafts/drf_plan': () => json(200, draft({ id: 'drf_plan', kind: 'lesson_plan' }, { draft_id: 'drf_plan', title: 'План занятия: SQL JOIN', version: 1 })),
        'GET /api/drafts/drf_plan/versions': () => json(200, { versions: [] }),
      },
    )
    const cards = screen.getAllByRole('group', { name: 'Черновик' })
    expect(cards.map(card => card.textContent)).toEqual([
      'План занятия, версия 1План занятия: SQL JOINОткрыть',
      'Задание, версия 1Практика 4. Соединения таблиц (JOIN)Открыть',
    ])
    await user.click(within(cards[0]).getByRole('button', { name: 'Открыть' }))
    const panel = await screen.findByRole('complementary', { name: 'Черновик' })
    expect(await within(panel).findByRole('heading', { name: 'План занятия: SQL JOIN' })).toBeInTheDocument()
  })

  it('says «нужна модель» for an edit the offline stand-in could not understand', async () => {
    await chatWith(agentReply({ trace: [{ tool: 'update_draft', status: 'refused', detail_code: 'needs_model', sources: [] }] }))
    const steps = within(screen.getByRole('list', { name: 'Что сервер сделал за этот ход' })).getAllByRole('listitem')
    expect(steps.map(step => step.textContent)).toEqual(['Правканужна модель'])
  })
})

describe('focus and the desk panel', () => {
  const sourceStub: Record<string, Handler> = {
    'GET /api/sources': () => json(200, { anchor: 'db/praktika-4#intro', course_id: 'db', document_slug: 'praktika-4', document_title: 'Практика 4', section_title: 'Введение', text: 'Текст.' }),
  }

  it('moves focus into the panel when a citation opens it, announces it, and back on «Закрыть панель»', async () => {
    const { user } = await chatWith(agentReply(), sourceStub)
    const citation = screen.getAllByRole('button', { name: /^Источник 1:/ })[0]
    await user.click(citation)
    const panel = await screen.findByRole('complementary', { name: 'Источники ответа' })
    await waitFor(() => expect(panel.querySelector('[data-desk-frame]')).toHaveFocus())
    await waitFor(() => expect(document.querySelector('[data-astryx-live-region="polite"]')?.textContent).toContain('Открыто в панели: Источники ответа'))
    await user.click(within(panel).getByRole('button', { name: 'Закрыть панель' }))
    await waitFor(() => expect(citation).toHaveFocus())
  })

  it('closes the panel when the teacher opens another conversation', async () => {
    const { user, router } = await chatWith(agentReply(), {
      ...sourceStub,
      'GET /api/conversations/cnv_2/messages': () => json(200, { messages: [] }),
    })
    await user.click(screen.getAllByRole('button', { name: /^Источник 1:/ })[0])
    await screen.findByRole('complementary', { name: 'Источники ответа' })
    await router.navigate('/c/cnv_2')
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
    expect(queryVisibleText('Введение')).toBeNull()
  })
})

describe('the course select', () => {
  const courseSelect = () => screen.getByRole('combobox', { name: 'Курс' })

  async function chooseCourse(user: ReturnType<typeof userEvent.setup>, title: string) {
    await user.click(await screen.findByRole('combobox', { name: 'Курс' }))
    await user.click(await screen.findByRole('option', { name: title }))
  }

  it('says what it is set to, sends the course, and keeps it for the conversation it started', async () => {
    const user = userEvent.setup()
    const { fetchMock, router } = renderSignedIn('/', { ...conversationsStub, ...historyAfterTurn(), 'POST /api/chat': () => json(200, agentReply()) })
    await waitFor(() => expect(courseSelect()).toHaveTextContent('Курс: по сообщению'))
    await chooseCourse(user, 'Базы данных')
    expect(courseSelect()).toHaveTextContent('Курс: Базы данных')
    await sendMessage(user, 'Что сдавать по JOIN?')
    await waitFor(() => expect(router.state.location.pathname).toBe('/c/cnv_1'))
    expect(chatBodies(fetchMock)[0]).toMatchObject({ course_id: 'db' })
    expect(courseSelect()).toHaveTextContent('Курс: Базы данных')
  })

  it('starts a new conversation with no course', async () => {
    const user = userEvent.setup()
    const { router } = renderSignedIn('/', { ...conversationsStub, ...historyAfterTurn(), 'POST /api/chat': () => json(200, agentReply()) })
    await chooseCourse(user, 'Базы данных')
    await sendMessage(user, 'Что сдавать по JOIN?')
    await waitFor(() => expect(router.state.location.pathname).toBe('/c/cnv_1'))
    await user.click(screen.getAllByRole('link', { name: 'Новый разговор' })[0])
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    await waitFor(() => expect(courseSelect()).toHaveTextContent('Курс: по сообщению'))
  })

  it('clears the course on «Новый разговор» taken from the empty conversation itself', async () => {
    const user = userEvent.setup()
    const { router } = renderSignedIn('/', conversationsStub)
    await chooseCourse(user, 'Базы данных')
    expect(courseSelect()).toHaveTextContent('Курс: Базы данных')
    const before = router.state.location.key
    await user.click(screen.getAllByRole('link', { name: 'Новый разговор' })[0])
    await waitFor(() => expect(router.state.location.key).not.toBe(before))
    expect(router.state.location.pathname).toBe('/')
    await waitFor(() => expect(courseSelect()).toHaveTextContent('Курс: по сообщению'))
  })

  it('keeps the course through the page’s own clearing of a work sent from «Работы»', async () => {
    const user = userEvent.setup()
    const work = deferred()
    const { router } = renderSignedIn('/', {
      ...conversationsStub,
      'GET /api/submissions/sub_1': () => work.promise,
    })
    await screen.findByRole('heading', { name: 'Чем помочь сегодня?' })
    await act(async () => {
      await router.navigate('/', { state: { submissionId: 'sub_1' } })
    })
    await chooseCourse(user, 'Базы данных')
    const key = router.state.location.key
    await act(async () => {
      work.resolve(json(200, { id: 'sub_1', name: 'practice4.sql', size: 10, created_at: '2026-12-02T08:00:00+09:00', text: 'SELECT 1;' }))
      await work.promise
    })
    // The work is attached and the state cleared (a replace, a new key) — not a new visit.
    expect(await screen.findByText('practice4.sql')).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.key).not.toBe(key))
    // Let the page render the replace (RouterProvider applies it in a transition).
    await act(async () => {})
    expect(courseSelect()).toHaveTextContent('Курс: Базы данных')
  })

  it('returns to no course and says so when the server refuses the course', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/', {
      ...conversationsStub,
      'POST /api/chat': () => json(403, apiError('course_forbidden', 'Нет доступа к этому курсу.')),
    })
    await chooseCourse(user, 'Анализ данных')
    await sendMessage(user, 'Что сдавать по JOIN?')
    expect(await findVisibleText(/Выбор курса сброшен/)).toBeInTheDocument()
    expect(courseSelect()).toHaveTextContent('Курс: по сообщению')
    expect(chatBodies(fetchMock)[0]).toMatchObject({ course_id: 'da' })
  })
})
