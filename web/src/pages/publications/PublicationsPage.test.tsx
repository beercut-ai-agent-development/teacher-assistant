import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { publication } from '../../test/fixtures'
import { json, renderSignedIn } from '../../test/render'

describe('PublicationsPage', () => {
  it('shows the records and a counter equal to the total the server returned', async () => {
    renderSignedIn('/publications', {
      'GET /api/publications': () =>
        json(200, {
          publications: [publication(), publication({ id: 'pub_second', title: 'Объявление для ИС-21', kind: 'announcement', deadline: null })],
          total: 2,
        }),
    })

    expect(await screen.findByText('pub_08d620d8ec09')).toBeInTheDocument()
    expect(screen.getByText('Объявление для ИС-21')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Записей в журнале' })).toHaveTextContent('2')
  })

  it('lists the newest record first', async () => {
    renderSignedIn('/publications', {
      'GET /api/publications': () =>
        json(200, {
          publications: [
            publication({ id: 'pub_old', title: 'Старое задание', published_at: '2026-12-01T10:00:00+09:00' }),
            publication({ id: 'pub_new', title: 'Новое задание', published_at: '2026-12-02T08:00:00+09:00' }),
          ],
          total: 2,
        }),
    })
    const table = await screen.findByRole('table')
    await within(table).findByText('pub_new')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows[0]).toHaveTextContent('Новое задание')
    expect(rows[1]).toHaveTextContent('Старое задание')
  })

  it('says how the journal fills when it is empty', async () => {
    renderSignedIn('/publications', { 'GET /api/publications': () => json(200, { publications: [], total: 0 }) })
    expect(await screen.findByText('Публикаций пока нет')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Открыть черновики' })).toHaveAttribute('href', '/drafts')
    expect(screen.getByRole('status', { name: 'Записей в журнале' })).toHaveTextContent('0')
  })
})
