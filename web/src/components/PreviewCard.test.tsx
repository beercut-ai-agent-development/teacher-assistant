import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { apiError, preview, publication } from '../test/fixtures'
import { expectAnnounced, notInLiveRegion } from '../test/a11y'
import { deferred, json, renderRoutes, stubApi } from '../test/render'
import { PreviewCard } from './PreviewCard'

function renderCard(handlers: Parameters<typeof stubApi>[0], onShowCurrentVersion = vi.fn()) {
  const fetchMock = stubApi(handlers)
  const result = renderRoutes(
    [{ path: '/', element: <PreviewCard preview={preview()} onShowCurrentVersion={onShowCurrentVersion} /> }],
    '/',
  )
  return { ...result, fetchMock, onShowCurrentVersion }
}

const confirmCalls = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/confirm'))

describe('PreviewCard', () => {
  it('shows what will be published: course, group, title, deadline and the text', async () => {
    renderCard({})
    const card = screen.getByRole('region', { name: 'Предпросмотр публикации' })
    expect(within(card).getByText('Базы данных')).toBeInTheDocument()
    expect(within(card).getByText('ИС-21')).toBeInTheDocument()
    expect(within(card).getByText('6 декабря, 18:00')).toBeInTheDocument()
    expect(within(card).getByRole('heading', { name: 'Практика 4. Соединения таблиц (JOIN)' })).toBeInTheDocument()
    expect(within(card).getByText(/Один SQL-файл/)).toBeInTheDocument()
  })

  it('sends one confirmation on a double click and shows that it is working', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    const { fetchMock } = renderCard({ 'POST /api/previews/prv_1/confirm': () => pending.promise })

    const button = screen.getByRole('button', { name: 'Подтвердить публикацию' })
    await user.dblClick(button)
    await user.click(button)

    expect(confirmCalls(fetchMock)).toHaveLength(1)
    expect(screen.getByRole('button', { name: /Подтвердить публикацию/ })).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText(/Запись в журнале/, notInLiveRegion)).toBeNull()

    pending.resolve(json(200, { publication: publication(), created: true }))
    expect(await screen.findByText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument()
    expect(screen.getByText('Опубликовано', { selector: '[data-result] *' })).toBeInTheDocument()
    expect(confirmCalls(fetchMock)).toHaveLength(1)
    await expectAnnounced('Опубликовано. Запись в журнале: pub_08d620d8ec09.', 'polite')
    expect(screen.getByRole('group', { name: 'Результат публикации' })).toHaveFocus()
  })

  it('says the version is outdated after 409 stale_confirmation, offers the current one and never says published', async () => {
    const user = userEvent.setup()
    const { onShowCurrentVersion } = renderCard({
      'POST /api/previews/prv_1/confirm': () =>
        json(
          409,
          apiError('stale_confirmation', 'Подтверждение относится к устаревшей версии черновика. Ничего не опубликовано.', {
            draft_id: 'drf_assign',
            current_version: 3,
            preview_status: 'stale',
          }),
        ),
    })

    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))

    expect(await screen.findByText('Версия устарела: текст меняли или публикацию отменили')).toBeInTheDocument()
    expect(screen.getByText(/Актуальная версия — 3\. Ничего не опубликовано\./, notInLiveRegion)).toBeInTheDocument()
    expect(screen.queryByText('Опубликовано', { selector: '[data-result] *' })).toBeNull()
    expect(screen.queryByText(/Запись в журнале/, notInLiveRegion)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    // The last step of the stepper is not reached.
    const stepper = screen.getByRole('list', { name: 'Шаги публикации' })
    expect(within(stepper).getByText('Опубликовано').closest('li')).not.toHaveAttribute('aria-current', 'step')

    await expectAnnounced('Версия устарела: текст меняли или публикацию отменили. Ничего не опубликовано.', 'assertive')
    expect(screen.getByRole('group', { name: 'Результат публикации' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Показать актуальную версию' }))
    expect(onShowCurrentVersion).toHaveBeenCalledWith('drf_assign')
  })

  it('says the version was already published when the server returns created: false', async () => {
    const user = userEvent.setup()
    renderCard({ 'POST /api/previews/prv_1/confirm': () => json(200, { publication: publication(), created: false }) })

    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Эта версия уже опубликована')).toBeInTheDocument()
    expect(screen.getByText('Запись в журнале: pub_08d620d8ec09')).toBeInTheDocument()
    await expectAnnounced('Эта версия уже опубликована. Запись в журнале: pub_08d620d8ec09.', 'polite')
    expect(screen.getByRole('group', { name: 'Результат публикации' })).toHaveFocus()
  })

  it('says the role may not publish after 403 publish_forbidden', async () => {
    const user = userEvent.setup()
    renderCard({
      'POST /api/previews/prv_1/confirm': () => json(403, apiError('publish_forbidden', 'Нет права публиковать в этом курсе.')),
    })

    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Нет права публиковать')).toBeInTheDocument()
    expect(screen.getByText(/Нет права публиковать в этом курсе\./, notInLiveRegion)).toBeInTheDocument()
    expect(screen.queryByText('Опубликовано', { selector: '[data-result] *' })).toBeNull()
    await expectAnnounced(/Нет права публиковать\. Нет права публиковать в этом курсе\./, 'assertive')
    expect(screen.getByRole('group', { name: 'Результат публикации' })).toHaveFocus()
  })

  it('says the result is unknown when the connection drops during confirmation, and lets it be repeated', async () => {
    const user = userEvent.setup()
    let calls = 0
    const { fetchMock } = renderCard({
      'POST /api/previews/prv_1/confirm': () => {
        calls += 1
        if (calls === 1) throw new TypeError('Failed to fetch')
        return json(200, { publication: publication(), created: false })
      },
    })

    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Результат неизвестен')).toBeInTheDocument()
    expect(screen.getByText(/повтор не создаст вторую запись/, notInLiveRegion)).toBeInTheDocument()
    expect(screen.queryByText(/не подтверждена/, notInLiveRegion)).toBeNull()
    await expectAnnounced(/Результат неизвестен\./, 'assertive')

    await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию' }))
    expect(await screen.findByText('Эта версия уже опубликована')).toBeInTheDocument()
    expect(confirmCalls(fetchMock)).toHaveLength(2)
  })

  it('cancels the publication', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderCard({
      'POST /api/previews/prv_1/cancel': () => json(200, preview({ status: 'cancelled' })),
    })

    await user.click(screen.getByRole('button', { name: 'Отменить' }))
    expect(await screen.findByText('Публикация отменена')).toBeInTheDocument()
    const cancels = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/cancel'))
    expect(cancels).toHaveLength(1)
    expect(confirmCalls(fetchMock)).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Подтвердить публикацию' })).toBeNull()
    await expectAnnounced('Публикация отменена. Ничего не опубликовано.', 'polite')
    expect(screen.getByRole('group', { name: 'Результат публикации' })).toHaveFocus()
  })
})
