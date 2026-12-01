import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { json, renderSignedIn } from '../../test/render'

describe('SchedulePage', () => {
  it('shows the lessons of the period', async () => {
    renderSignedIn('/schedule', {
      'GET /api/schedule': () =>
        json(200, {
          lessons: [
            {
              id: 'lesson-1',
              course_id: 'db',
              course_title: 'Базы данных',
              group_id: 'ИС-21',
              starts_at: '2026-12-02T09:00:00+09:00',
              ends_at: '2026-12-02T10:30:00+09:00',
              kind: 'практика',
              topic: 'SQL JOIN',
              room: 'А-305',
            },
          ],
        }),
    })

    expect(await screen.findByText('SQL JOIN')).toBeInTheDocument()
    expect(screen.getByText('09:00–10:30')).toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toBeInTheDocument()
  })

  it('says at once that the schedule is unavailable, without retrying', async () => {
    const { fetchMock } = renderSignedIn('/schedule', {
      'GET /api/schedule': () =>
        json(503, {
          error: { code: 'source_unavailable', message: 'Источник данных временно недоступен.', details: { source: 'schedule' } },
        }),
    })

    expect(await screen.findByRole('heading', { name: 'Расписание сейчас недоступно' })).toBeInTheDocument()
    const scheduleCalls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/schedule'))
    expect(scheduleCalls).toHaveLength(1)
  })
})
