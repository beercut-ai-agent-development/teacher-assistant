// The preview card of a reply: its state is the server's, read on mount and after every turn.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Draft, Preview, PreviewStatus, Publication } from '../../api/types'
import { findVisibleText, queryVisibleText } from '../../test/a11y'
import { agentReply, apiError, draft, draftVersion, preview, publication } from '../../test/fixtures'
import { deferred, json, renderSignedIn, type Handler } from '../../test/render'
import { callsTo, conversationsStub, historyAfterTurn, sendMessage } from './testKit'

/** A small stand: the preview's status, the draft and the journal change as the test says. */
function stand() {
  const state: { status: PreviewStatus; draft: Draft; publications: Publication[]; replies: ReturnType<typeof agentReply>[] } = {
    status: 'pending',
    draft: draft(),
    publications: [],
    replies: [agentReply({ draft_id: 'drf_assign', preview: preview() })],
  }
  const handlers: Record<string, Handler> = {
    ...conversationsStub,
    ...historyAfterTurn(),
    'POST /api/chat': () => json(200, state.replies.shift() ?? agentReply()),
    'GET /api/previews/prv_1': () => json(200, preview({ status: state.status }) satisfies Preview),
    'GET /api/drafts/drf_assign': () => json(200, state.draft),
    'GET /api/drafts/drf_assign/versions': () => json(200, { versions: [state.draft.current] }),
    'GET /api/publications': () => json(200, { publications: state.publications, total: state.publications.length }),
    'GET /api/drafts': () => json(200, { drafts: [] }),
  }
  return { state, handlers }
}

const card = () => screen.getByRole('region', { name: 'Предпросмотр публикации' })

async function openPreview(handlers: Record<string, Handler>) {
  const user = userEvent.setup()
  const rendered = renderSignedIn('/', handlers)
  await sendMessage(user, 'Срок сдачи 06.12.2026 в 18:00, опубликуй задание')
  await within(await screen.findByRole('region', { name: 'Предпросмотр публикации' })).findByRole('button', {
    name: 'Подтвердить публикацию',
  })
  return { user, ...rendered }
}

describe('the preview card in the conversation', () => {
  it('offers no button until the server has said the preview is still open', async () => {
    const user = userEvent.setup()
    const { handlers } = stand()
    const read = deferred()
    renderSignedIn('/', { ...handlers, 'GET /api/previews/prv_1': () => read.promise })
    await sendMessage(user, 'опубликуй задание')
    expect(await within(await screen.findByRole('region', { name: 'Предпросмотр публикации' })).findByText(/Проверяю/)).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    read.resolve(json(200, preview()))
    expect(await within(card()).findByRole('button', { name: 'Подтвердить публикацию' })).toBeInTheDocument()
  })

  it('confirms once on a double click and shows «Опубликовано» with the record id', async () => {
    const { state, handlers } = stand()
    const pending = deferred()
    const { user, fetchMock } = await openPreview({ ...handlers, 'POST /api/previews/prv_1/confirm': () => pending.promise })
    const button = within(card()).getByRole('button', { name: 'Подтвердить публикацию' })
    await user.dblClick(button)
    expect(callsTo(fetchMock, '/api/previews/prv_1/confirm')).toBe(1)
    expect(button).toHaveAttribute('aria-busy', 'true')
    state.status = 'confirmed'
    state.publications = [publication()]
    pending.resolve(json(200, { publication: publication(), created: true }))
    expect(await findVisibleText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument()
    expect(screen.getByText('Опубликовано', { selector: '[data-result] *' })).toBeInTheDocument()
    expect(callsTo(fetchMock, '/api/previews/prv_1/confirm')).toBe(1)
  })

  it('after a typed «Подтверждаю» the older card shows «Опубликовано» with the record and no button', async () => {
    const { state, handlers } = stand()
    const { user } = await openPreview(handlers)
    state.replies.push(agentReply({ text: 'Опубликовано.', publication: publication(), trace: [{ tool: 'confirm_publication', status: 'ok', sources: [] }] }))
    state.status = 'confirmed'
    state.publications = [publication()]
    await sendMessage(user, 'Подтверждаю')
    await waitFor(() => expect(within(card()).getByText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument())
    expect(within(card()).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    expect(within(card()).getByText('Опубликовано', { selector: '[data-result] *' })).toBeInTheDocument()
  })

  it('after an edit of the draft the older card says the version is outdated and offers no button', async () => {
    const { state, handlers } = stand()
    const { user } = await openPreview(handlers)
    state.replies.push(agentReply({ text: 'Черновик обновлён: задание, версия 3.', trace: [{ tool: 'update_draft', status: 'ok', sources: [] }] }))
    state.draft = draft({}, { version: 3, content_hash: 'hash-v3' })
    await sendMessage(user, 'Замени «два запроса» на «три запроса»')
    expect(await within(card()).findByText('Версия устарела: текст меняли или публикацию отменили')).toBeInTheDocument()
    expect(within(card()).getByText('Актуальная версия — 3. Ничего не опубликовано.')).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('keeps a confirmed card confirmed after switching conversations and back', async () => {
    const { state, handlers } = stand()
    const { router } = await openPreview({
      ...handlers,
      'GET /api/conversations/cnv_2/messages': () => json(200, { messages: [] }),
    })
    state.status = 'confirmed'
    state.publications = [publication()]
    await router.navigate('/c/cnv_2')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Предпросмотр публикации' })).toBeNull())
    await router.navigate('/c/cnv_1')
    await waitFor(() => expect(within(card()).getByText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument())
    expect(within(card()).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('says the version is outdated after 409 stale_confirmation and never shows «Опубликовано»', async () => {
    const { state, handlers } = stand()
    const { user } = await openPreview({
      ...handlers,
      'POST /api/previews/prv_1/confirm': () => {
        state.status = 'stale'
        state.draft = draft({}, { version: 3, content_hash: 'hash-v3' })
        return json(409, apiError('stale_confirmation', 'Подтверждение относится к устаревшей версии.', { draft_id: 'drf_assign', current_version: 3 }))
      },
      'GET /api/drafts/drf_assign/versions': () => json(200, { versions: [draftVersion({ version: 3 }), draftVersion()] }),
    })
    await user.click(within(card()).getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await findVisibleText('Версия устарела: текст меняли или публикацию отменили')).toBeInTheDocument()
    expect(screen.queryByText('Опубликовано', { selector: '[data-result] *' })).toBeNull()
    expect(queryVisibleText(/Запись в журнале/)).toBeNull()
    // «Показать актуальную версию» opens the current draft in the desk panel.
    await user.click(screen.getByRole('button', { name: 'Показать актуальную версию' }))
    const panel = await screen.findByRole('complementary', { name: 'Черновик' })
    expect(await within(panel).findByText('Версия 3', { selector: '[data-token="version"] *' })).toBeInTheDocument()
  })

  it('says the version is already published when the server answers created: false', async () => {
    const { handlers } = stand()
    const { user } = await openPreview({
      ...handlers,
      'POST /api/previews/prv_1/confirm': () => json(200, { publication: publication(), created: false }),
    })
    await user.click(within(card()).getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Эта версия уже опубликована', { selector: '[data-result] *' })).toBeInTheDocument()
    expect(screen.queryByText('Опубликовано', { selector: '[data-result] *' })).toBeNull()
  })

  it('says the role may not publish after 403 from the chat card', async () => {
    const { handlers } = stand()
    const { user } = await openPreview({
      ...handlers,
      'POST /api/previews/prv_1/confirm': () => json(403, apiError('publish_forbidden', 'Публиковать в этом курсе может только его преподаватель.')),
    })
    await user.click(within(card()).getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await within(card()).findByText('Нет права публиковать')).toBeInTheDocument()
    expect(within(card()).getByText(/Публиковать в этом курсе может только его преподаватель\. Ничего не опубликовано\./)).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('cancels from the chat card: nothing is published and no button comes back after the next turn', async () => {
    const { state, handlers } = stand()
    const { user, fetchMock } = await openPreview({
      ...handlers,
      'POST /api/previews/prv_1/cancel': () => {
        state.status = 'cancelled'
        return json(200, preview({ status: 'cancelled' }))
      },
    })
    await user.click(within(card()).getByRole('button', { name: 'Отменить' }))
    expect(await within(card()).findByText('Публикация отменена')).toBeInTheDocument()
    expect(callsTo(fetchMock, '/api/previews/prv_1/confirm')).toBe(0)
    await sendMessage(user, 'Спасибо')
    await waitFor(() => expect(callsTo(fetchMock, '/api/chat')).toBe(2))
    await waitFor(() => expect(within(card()).getByText('Публикация отменена')).toBeInTheDocument())
    expect(within(card()).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
  })

  it('keeps the text to confirm in view when its state cannot be read, and offers no button', async () => {
    const { handlers } = stand()
    handlers['GET /api/previews/prv_1'] = () => json(500, apiError('internal', 'Сервер не ответил.'))
    const user = userEvent.setup()
    renderSignedIn('/', handlers)
    await sendMessage(user, 'Срок сдачи 06.12.2026 в 18:00, опубликуй задание')
    expect(await findVisibleText('Не удалось проверить предпросмотр')).toBeInTheDocument()
    const region = await screen.findByRole('region', { name: 'Предпросмотр публикации' })
    expect(within(region).getByText(/Напишите два запроса к базе/)).toBeInTheDocument()
    expect(within(region).queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument()
  })

  it('keeps an actionable card when a later background read fails', async () => {
    const { handlers } = stand()
    let reads = 0
    handlers['GET /api/previews/prv_1'] = () => (++reads === 1 ? json(200, preview()) : json(500, apiError('internal', 'Сервер не ответил.')))
    await openPreview(handlers)
    // The next turn refreshes the preview's state; that read fails.
    const user = userEvent.setup()
    await sendMessage(user, 'Спасибо')
    await waitFor(() => expect(reads).toBeGreaterThan(1))
    expect(within(card()).getByRole('button', { name: 'Подтвердить публикацию' })).toBeInTheDocument()
    expect(queryVisibleText('Не удалось проверить предпросмотр')).toBeNull()
  })
})
