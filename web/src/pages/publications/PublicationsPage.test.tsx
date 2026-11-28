import { screen } from '@testing-library/react'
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

  it('says how the journal fills when it is empty', async () => {
    renderSignedIn('/publications', { 'GET /api/publications': () => json(200, { publications: [], total: 0 }) })
    expect(await screen.findByText('Публикаций пока нет')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Записей в журнале' })).toHaveTextContent('0')
  })
})
