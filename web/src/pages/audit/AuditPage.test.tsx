import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { auditRecords } from '../../test/fixtures'
import { json, renderSignedIn } from '../../test/render'

describe('AuditPage', () => {
  it('shows only time, tool, status, code and identifiers', async () => {
    renderSignedIn('/audit', { 'GET /api/audit': () => json(200, { records: auditRecords }) })

    const table = await screen.findByRole('table')
    const headers = within(table).getAllByRole('columnheader').map(cell => cell.textContent)
    expect(headers).toEqual(['Время', 'Инструмент', 'Статус', 'Код', 'Запрос и трасса'])
    expect(within(table).getByText('Проверка работы')).toBeInTheDocument()
    expect(within(table).getByText('Предпросмотр')).toBeInTheDocument()
    expect(within(table).getByText('publish_intent_required')).toBeInTheDocument()
    expect(within(table).getByText('req_2bfbd9fbd87f')).toBeInTheDocument()
    expect(within(table).getByText('trc_cad9c1867454')).toBeInTheDocument()
    // Each record renders exactly its fields: no field of the record is a text beyond these.
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toBe('02.12.2026 08:00:00Проверка работыreview_submissionвыполнено—req_2bfbd9fbd87ftrc_cad9c1867454')
  })

  it('says how the log fills when it is empty', async () => {
    renderSignedIn('/audit', { 'GET /api/audit': () => json(200, { records: [] }) })
    expect(await screen.findByText('Журнал действий пуст')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Открыть чат' })).toHaveAttribute('href', '/')
  })

  it('labels the identifiers on a narrow screen and shows one line when they are equal', async () => {
    // A narrow screen: every width query matches.
    vi.spyOn(window, 'matchMedia').mockImplementation(
      query =>
        ({
          matches: query.includes('width <'),
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    )
    const direct = { ...auditRecords[1], id: 10, request_id: 'req_same', trace_id: 'req_same' }
    renderSignedIn('/audit', { 'GET /api/audit': () => json(200, { records: [auditRecords[0], direct] }) })

    const table = await screen.findByRole('table')
    expect(within(table).getByText('Запрос: req_2bfbd9fbd87f')).toBeInTheDocument()
    expect(within(table).getByText('Трасса: trc_cad9c1867454')).toBeInTheDocument()
    expect(within(table).getByText('Запрос и трасса: req_same')).toBeInTheDocument()
    expect(within(table).queryByText('Трасса: req_same')).toBeNull()
  })
})
