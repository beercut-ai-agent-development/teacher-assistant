// A reply of the conversation, part by part (docs/handoff/mobile-conversation.md): the line of the
// turn, the citations and their fragments, one card per draft, the review, the files, the preview
// card driven by the server's state of the preview, the publication, «Без модели» and a turn cut
// short. Server answers are the offline stand's (src/test/chat-fixtures.ts).
import * as Sharing from 'expo-sharing'
import { userEvent } from '@testing-library/react-native'
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'
import { AccessibilityInfo } from 'react-native'

import type { AgentReply } from '@/api/types'
import { NEW_CONVERSATION, showThread } from '@/lib/chatDraft'
import { forgetAllEdits } from '@/lib/unsavedEdits'
import { TOKEN_KEY } from '@/session'
import {
  DRAFT_S5,
  REPLY_S1,
  REPLY_S2_ANSWER,
  REPLY_S3,
  REPLY_S5,
  REPLY_S7_PUBLISHED,
  REPLY_S9,
  REPLY_S10,
  SOURCE_DA_TEMA4,
} from '../chat-fixtures'
import { CONFIRM_CREATED, STALE_CONFIRMATION } from '../fixtures'
import { secureStoreMock } from '../secure-store'
import { apiError, SIGNED_IN_ROUTES, stubServer } from '../server'

type Routes = Parameters<typeof stubServer>[0]

const OFFLINE_SENTENCE = 'Модель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.'

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
  forgetAllEdits()
})

function held() {
  let release: () => void = () => undefined
  const promise = new Promise<void>(resolve => {
    release = resolve
  })
  return { promise, release }
}

/** Opens the chat, sends one message and waits for the reply's text. */
async function turn(reply: AgentReply, routes: Routes = {}, question = 'Вопрос') {
  const server = stubServer({
    ...SIGNED_IN_ROUTES,
    'POST /api/chat': { body: reply },
    [`GET /api/conversations/${reply.conversation_id}/messages`]: { body: { messages: [] } },
    ...routes,
  })
  await renderRouter('./src/app', { initialUrl: '/' })
  await act(async () => fireEvent.changeText(await screen.findByLabelText('Сообщение'), question))
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Отправить' })))
  await screen.findByTestId('reply-text')
  return { ...server, user: userEvent.setup() }
}

describe('the line of the turn', () => {
  it('names each step with its status in agreeing words; a refusal for want of the model reads «нужна модель»', async () => {
    const reply: AgentReply = {
      ...REPLY_S1,
      trace: [
        { tool: 'get_schedule', status: 'ok', detail_code: null, sources: [] },
        { tool: 'search_course', status: 'empty', detail_code: null, sources: [] },
        { tool: 'save_draft', status: 'refused', detail_code: 'needs_model', sources: [] },
        { tool: 'confirm_publication', status: 'invalid', detail_code: 'stale_confirmation', sources: [] },
        { tool: 'search_course', status: 'needs_clarification', detail_code: 'course_ambiguous', sources: [] },
      ],
    }
    await turn(reply)
    const line = screen.getByLabelText('Что сервер сделал за этот ход')
    expect(within(line).getAllByTestId('turn-step')).toHaveLength(5)
    expect(within(line).getByLabelText('Расписание: получено')).toBeOnTheScreen()
    expect(within(line).getByLabelText('Материалы: пусто')).toBeOnTheScreen()
    expect(within(line).getByLabelText('Черновик: нужна модель')).toBeOnTheScreen()
    expect(within(line).getByLabelText('Публикация: отклонена')).toBeOnTheScreen()
    expect(within(line).getByLabelText('Материалы: нужно уточнение')).toBeOnTheScreen()
  })

  it('a step that opens something says so by more than its colour: a chevron, the button role and a hint; a plain step has none', async () => {
    const reply: AgentReply = {
      ...REPLY_S1,
      trace: [
        { tool: 'get_schedule', status: 'ok', detail_code: null, sources: [] },
        { tool: 'save_draft', status: 'refused', detail_code: 'needs_model', sources: [] },
      ],
    }
    await turn(reply)
    const plain = screen.getByLabelText('Расписание: получено')
    expect(within(plain).queryByTestId('turn-step-chevron', { includeHiddenElements: true })).toBeNull()
    expect(plain).not.toHaveProp('accessibilityHint')
    const opens = screen.getByLabelText('Черновик: нужна модель')
    expect(within(opens).getByTestId('turn-step-chevron', { includeHiddenElements: true })).toBeTruthy()
    expect(opens).toHaveProp('accessibilityRole', 'button')
    expect(opens).toHaveProp('accessibilityHint', 'Показывает код шага')
  })

  it('opens the sources of a step', async () => {
    await turn(REPLY_S2_ANSWER, { 'GET /api/sources': { body: SOURCE_DA_TEMA4 } })
    const user = userEvent.setup()
    await user.press(screen.getByLabelText('Материалы: найдены, 3 источника'))
    expect(await screen.findByText('Материалы: источники шага')).toBeOnTheScreen()
    expect(await screen.findByText(SOURCE_DA_TEMA4.section_title)).toBeOnTheScreen()
  })

  it('marks a turn answered without the model with one chip and shows the server text as it is', async () => {
    await turn(REPLY_S1)
    expect(screen.getAllByText('Без модели')).toHaveLength(1)
    expect(screen.getByTestId('offline-chip')).toHaveProp('accessibilityHint', 'Ответ собран без языковой модели')
    // The server's own sentence stays; the client adds none of its own.
    expect(screen.getByTestId('reply-text')).toHaveTextContent(OFFLINE_SENTENCE, { exact: false })
    expect(screen.queryByText('Ответ собран без языковой модели')).toBeNull()
  })

  it('keeps everything the turn did when it was cut short', async () => {
    await turn({ ...REPLY_S3, status: 'llm_unavailable' })
    expect(screen.getByText('Модель не ответила')).toBeOnTheScreen()
    expect(screen.getAllByTestId('draft-card')).toHaveLength(2)
  })
})

describe('citations', () => {
  it('a source opens its fragment as the server returns it, with a way to the document', async () => {
    const { requests, user } = await turn(REPLY_S2_ANSWER, { 'GET /api/sources': { body: SOURCE_DA_TEMA4 } })
    await user.press(screen.getByRole('button', { name: `[1] ${REPLY_S2_ANSWER.sources[0].title}` }))
    expect(await screen.findByText(SOURCE_DA_TEMA4.section_title)).toBeOnTheScreen()
    expect(requests.find(r => r.path.startsWith('/api/sources'))?.path).toBe(
      `/api/sources?anchor=${encodeURIComponent(REPLY_S2_ANSWER.sources[0].anchor)}`,
    )
    await user.press(screen.getByRole('button', { name: 'Открыть документ в материалах' }))
    await waitFor(() => expect(screen).toHavePathname('/more/materials/da/praktikum'))
  })

  it('a citation in the text is marked when the reply has that source', async () => {
    await turn({ ...REPLY_S2_ANSWER, text: 'Сдайте CSV-файл [1]. Подробности — [7].' }, { 'GET /api/sources': { body: SOURCE_DA_TEMA4 } })
    const user = userEvent.setup()
    // [7] has no source in the reply: it stays plain text.
    expect(screen.getAllByRole('link')).toHaveLength(1)
    await user.press(screen.getByRole('link', { name: `Источник 1: ${REPLY_S2_ANSWER.sources[0].title}` }))
    expect(await screen.findByText(SOURCE_DA_TEMA4.section_title)).toBeOnTheScreen()
  })

  it('lists the sources once, as rows under the reply, in place of the text\'s «Источники:» block; a row opens the sheet at its source', async () => {
    const sources = REPLY_S2_ANSWER.trace[0].sources
    const block = ['Источники:', ...sources.map((source, index) => `[${index + 1}] ${source.title}`)].join('\n')
    const text = `Сдайте CSV-файл [1]; темы [2] и [3] — для повторения.\n\n${block}`
    const { requests, user } = await turn({ ...REPLY_S2_ANSWER, text, sources }, { 'GET /api/sources': { body: SOURCE_DA_TEMA4 } })
    const replyText = screen.getByTestId('reply-text')
    expect(replyText).toHaveTextContent('Сдайте CSV-файл [1]; темы [2] и [3] — для повторения.')
    expect(screen.getAllByRole('link')).toHaveLength(3)
    const list = screen.getByLabelText('Источники ответа')
    for (const [index, source] of sources.entries()) {
      expect(replyText).not.toHaveTextContent(source.title, { exact: false })
      expect(within(list).getByRole('button', { name: `[${index + 1}] ${source.title}` })).toHaveProp(
        'accessibilityHint',
        'Открывает фрагмент источника',
      )
    }
    await user.press(within(list).getByRole('button', { name: `[2] ${sources[1].title}` }))
    expect(await screen.findByRole('button', { name: `[2] ${sources[1].title}`, selected: true })).toBeOnTheScreen()
    expect(requests.filter(r => r.path.startsWith('/api/sources')).map(r => r.path)).toEqual([
      `/api/sources?anchor=${encodeURIComponent(sources[1].anchor)}`,
    ])
  })

  it('S3: the nine sources are rows under the reply; the server\'s sentence after its block stays', async () => {
    await turn(REPLY_S3)
    const list = screen.getByLabelText('Источники ответа')
    for (const [index, source] of REPLY_S3.sources.entries()) {
      expect(within(list).getByRole('button', { name: `[${index + 1}] ${source.title}` })).toBeOnTheScreen()
    }
    expect(screen.getByTestId('reply-text')).not.toHaveTextContent('Источники:', { exact: false })
    expect(screen.getByTestId('reply-text')).toHaveTextContent(OFFLINE_SENTENCE, { exact: false })
  })

  it('keeps an «Источники:» block that lists other sources than the reply has, as the server wrote it', async () => {
    await turn({ ...REPLY_S2_ANSWER, text: 'Ответ [1].\n\nИсточники:\n[1] Другой документ' })
    expect(screen.getByTestId('reply-text')).toHaveTextContent('[1] Другой документ', { exact: false })
  })

  it('says so in the fragment\'s place when the materials are switched off', async () => {
    const down = 'Материалы курса сейчас недоступны.'
    const { user } = await turn(REPLY_S2_ANSWER, { 'GET /api/sources': apiError(503, 'source_unavailable', down) })
    await user.press(screen.getByRole('button', { name: `[1] ${REPLY_S2_ANSWER.sources[0].title}` }))
    expect(await screen.findByText(down)).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeOnTheScreen()
  })

  it('a fragment that fails again by «Повторить», in the same words, is told to VoiceOver again', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const down = 'Материалы курса сейчас недоступны.'
    const { requests, user } = await turn(REPLY_S2_ANSWER, { 'GET /api/sources': apiError(503, 'source_unavailable', down) })
    await user.press(screen.getByRole('button', { name: `[1] ${REPLY_S2_ANSWER.sources[0].title}` }))
    expect(await screen.findByText(down)).toBeOnTheScreen()
    const retry = () => screen.getByRole('button', { name: 'Повторить' })
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(announce.mock.calls.filter(([message]) => message === down)).toHaveLength(1)

    const reads = () => requests.filter(r => r.path.startsWith('/api/sources')).length
    const before = reads()
    await user.press(retry())
    await waitFor(() => expect(reads()).toBe(before + 1))
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(announce.mock.calls.filter(([message]) => message === down)).toHaveLength(2)
  })
})

describe('cards', () => {
  it('S3: one card per draft of the turn, in order, each opening its draft', async () => {
    const { user } = await turn(REPLY_S3)
    const cards = screen.getAllByTestId('draft-card')
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveTextContent('План занятия, версия 1', { exact: false })
    expect(cards[0]).toHaveTextContent('План занятия: SQL JOIN', { exact: false })
    expect(cards[1]).toHaveTextContent('Задание, версия 1', { exact: false })
    await user.press(within(cards[1]).getByRole('button', { name: 'Открыть' }))
    await waitFor(() => expect(screen).toHavePathname(`/drafts/${REPLY_S3.drafts[1].id}`))
  })

  it('S10: the review shows each criterion; one the server left to the teacher reads «нужна проверка преподавателя», never zero', async () => {
    const criteria = REPLY_S10.review!.criteria.map((criterion, index) => (index === 2 ? { ...criterion, points: null } : criterion))
    await turn({ ...REPLY_S10, review: { ...REPLY_S10.review!, criteria } })
    const rows = screen.getAllByTestId('review-criterion')
    expect(rows[0]).toHaveTextContent('3 из 3', { exact: false })
    expect(rows[0]).toHaveTextContent(`Найдено: ${criteria[0].fragment}`, { exact: false })
    expect(rows[1]).toHaveTextContent('0 из 3', { exact: false })
    expect(rows[2]).toHaveTextContent('нужна проверка преподавателя', { exact: false })
    expect(rows[2]).not.toHaveTextContent('0 из 4', { exact: false })
    expect(screen.getByText('Предложено баллов: 3 из 10')).toBeOnTheScreen()
    expect(screen.getByText('Отзыв остаётся черновиком: студенту он не публикуется.')).toBeOnTheScreen()
    // The review's own draft is opened by the review, not by a second card.
    expect(screen.queryAllByTestId('draft-card')).toHaveLength(0)
  })

  it('S9: the presentation downloads with the bearer header and opens the share sheet', async () => {
    const file = REPLY_S9.files[0]
    const { requests, user } = await turn(REPLY_S9, {
      [`GET ${file.url}`]: {
        file: {
          bytes: new Uint8Array([80, 75, 3, 4]),
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Content-Disposition': 'attachment; filename="slides.pptx"' },
        },
      },
    })
    expect(screen.getByText(file.name)).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Скачать' }))
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1))
    expect(requests.find(r => r.path === file.url)?.headers.Authorization).toBe('Bearer token-demo-1')
  })

  it('S9: a failed download says so on the card', async () => {
    const { user } = await turn(REPLY_S9, { [`GET ${REPLY_S9.files[0].url}`]: apiError(404, 'file_not_found', 'Файл не найден.') })
    await user.press(screen.getByRole('button', { name: 'Скачать' }))
    expect(await screen.findByText('Файл не скачан')).toBeOnTheScreen()
    expect(Sharing.shareAsync).not.toHaveBeenCalled()
  })

  it('S7: a publication the turn recorded shows the stamp and the record', async () => {
    await turn(REPLY_S7_PUBLISHED)
    const card = screen.getByTestId('publication-card')
    expect(within(card).getByTestId('stamp')).toBeOnTheScreen()
    // The stamp and the notice both say it, from the record the server returned.
    expect(within(card).getAllByText('Опубликовано')).toHaveLength(2)
    expect(screen.getByText(`Запись в журнале: ${REPLY_S7_PUBLISHED.publication!.id}`, { exact: false })).toBeOnTheScreen()
  })
})

describe('the preview card', () => {
  const preview = REPLY_S5.preview!
  const sameVersion = { ...DRAFT_S5, current: { ...DRAFT_S5.current, version: 2, content_hash: preview.content_hash } }
  const routes = (previewAnswer: Routes[string], draft: unknown = sameVersion): Routes => ({
    [`GET /api/previews/${preview.id}`]: previewAnswer,
    [`GET /api/drafts/${preview.draft_id}`]: { body: draft },
  })

  it('offers no button until the server has said the preview is pending, then offers the confirmation', async () => {
    const answer = held()
    await turn(REPLY_S5, routes(async () => {
      await answer.promise
      return { body: preview }
    }))
    expect(screen.getByTestId('chat-preview-card')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    await act(async () => answer.release())
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
  })

  it('shows the reply without the body it publishes (the card shows it)', async () => {
    await turn(REPLY_S5, routes({ body: preview }))
    const text = screen.getByTestId('reply-text')
    expect(text).toHaveTextContent('Срок сдачи: 06.12.2026 18:00.', { exact: false })
    expect(text).not.toHaveTextContent('Напишите два запроса', { exact: false })
    expect(within(screen.getByTestId('chat-preview-card')).getByTestId('preview-sheet')).toHaveTextContent('Напишите два запроса', { exact: false })
  })

  it('two taps confirm once, and «Опубликовано» comes with the record the server returned', async () => {
    const confirm = held()
    const { requests } = await turn(REPLY_S5, {
      ...routes({ body: preview }),
      [`POST /api/previews/${preview.id}/confirm`]: async () => {
        await confirm.promise
        return { body: CONFIRM_CREATED }
      },
    })
    const button = await screen.findByRole('button', { name: 'Подтвердить публикацию' })
    await act(async () => {
      fireEvent.press(button)
      fireEvent.press(button)
    })
    expect(screen.queryByText('Опубликовано')).toBeNull()
    await act(async () => confirm.release())
    expect(await screen.findByText(`Запись в журнале: ${CONFIRM_CREATED.publication.id}`)).toBeOnTheScreen()
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/confirm'))).toHaveLength(1)
  })

  it('an outdated confirmation (409) is never «Опубликовано»', async () => {
    const { user } = await turn(REPLY_S5, { ...routes({ body: preview }), [`POST /api/previews/${preview.id}/confirm`]: { status: 409, body: STALE_CONFIRMATION } })
    await user.press(await screen.findByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Версия устарела: текст меняли или публикацию отменили')).toBeOnTheScreen()
    expect(screen.queryByText('Опубликовано')).toBeNull()
  })

  it('a preview the server reports cancelled offers no button', async () => {
    await turn(REPLY_S5, routes({ body: { ...preview, status: 'cancelled' } }))
    expect(await screen.findByText('Публикация отменена')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('a pending preview of a draft edited since is outdated and offers no confirmation', async () => {
    await turn(REPLY_S5, routes({ body: preview }, DRAFT_S5))
    expect(await screen.findByText('Актуальная версия — 3. Ничего не опубликовано.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Подготовить заново' })).toBeOnTheScreen()
  })

  it('«Подготовить заново» on an outdated card shows the new preview of the current version in its place', async () => {
    const next = { ...preview, id: 'prv_next', version: 3, content_hash: DRAFT_S5.current.content_hash }
    const { requests, user } = await turn(REPLY_S5, {
      ...routes({ body: preview }, DRAFT_S5),
      [`POST /api/drafts/${preview.draft_id}/preview`]: { body: next },
      [`GET /api/previews/${next.id}`]: { body: next },
    })
    await user.press(await screen.findByRole('button', { name: 'Подготовить заново' }))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
    expect(screen.getByText('Задание, версия 3')).toBeOnTheScreen()
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/preview'))).toHaveLength(1)
  })

  it('the new preview stays in place after the conversation is left and opened again', async () => {
    const next = { ...preview, id: 'prv_next', version: 3, content_hash: DRAFT_S5.current.content_hash }
    const { requests, user } = await turn(REPLY_S5, {
      ...routes({ body: preview }, DRAFT_S5),
      [`POST /api/drafts/${preview.draft_id}/preview`]: { body: next },
      [`GET /api/previews/${next.id}`]: { body: next },
    })
    await user.press(await screen.findByRole('button', { name: 'Подготовить заново' }))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
    await act(async () => showThread(NEW_CONVERSATION))
    expect(await screen.findByText('Чем помочь?')).toBeOnTheScreen()
    await act(async () => showThread(REPLY_S5.conversation_id))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
    expect(screen.getByText('Задание, версия 3')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подготовить заново' })).toBeNull()
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/preview'))).toHaveLength(1)
  })

  it('a preview confirmed elsewhere reads «Опубликовано» from the journal, with no button', async () => {
    const record = { ...CONFIRM_CREATED.publication, preview_id: preview.id }
    await turn(REPLY_S5, { ...routes({ body: { ...preview, status: 'confirmed' } }), 'GET /api/publications': { body: { publications: [record], total: 1 } } })
    expect(await screen.findByText(`Запись в журнале: ${record.id}`)).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('a failed read says so and offers no button until a read succeeds', async () => {
    let fails = true
    const { user } = await turn(REPLY_S5, routes(() => (fails ? apiError(500, 'internal', 'Сервер не ответил.') : { body: preview })))
    expect(await screen.findByText('Не удалось проверить предпросмотр')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    expect(within(screen.getByTestId('chat-preview-card')).getByTestId('preview-sheet')).toHaveTextContent('Напишите два запроса', { exact: false })
    fails = false
    await user.press(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByRole('button', { name: 'Подтвердить публикацию' })).toBeOnTheScreen()
  })

  it('a read that fails again by «Повторить», in the same words, is told to VoiceOver again', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    const toldCheck = () => announce.mock.calls.filter(([message]) => String(message).startsWith('Не удалось проверить предпросмотр'))
    const { requests, user } = await turn(REPLY_S5, routes(apiError(500, 'internal', 'Сервер не ответил.')))
    expect(await screen.findByText('Не удалось проверить предпросмотр')).toBeOnTheScreen()
    const retry = () => screen.getByRole('button', { name: 'Повторить' })
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(toldCheck()).toHaveLength(1)

    const reads = () => requests.filter(r => r.path === `/api/previews/${preview.id}`).length
    const before = reads()
    await user.press(retry())
    await waitFor(() => expect(reads()).toBe(before + 1))
    await waitFor(() => expect(retry()).not.toBeBusy())
    expect(toldCheck()).toHaveLength(2)
  })
})
