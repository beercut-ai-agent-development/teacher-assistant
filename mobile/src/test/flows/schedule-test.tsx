import { userEvent } from '@testing-library/react-native'
import { renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import { TOKEN_KEY } from '@/session'
import { secureStoreMock } from '../secure-store'
import { apiError, LESSONS_TODAY, SIGNED_IN_ROUTES, stubServer } from '../server'

beforeEach(() => {
  secureStoreMock.__seed(TOKEN_KEY, 'token-demo-1')
})

describe('schedule', () => {
  it('shows the two lessons of 02.12.2026 with time, course, group and room', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/schedule': { body: { lessons: LESSONS_TODAY } } })
    await renderRouter('./src/app', { initialUrl: '/schedule' })

    const first = await screen.findByTestId('lesson-lesson-1')
    expect(within(first).getByText('09:00')).toBeOnTheScreen()
    expect(within(first).getByText('10:30')).toBeOnTheScreen()
    expect(within(first).getByText('ср, 2 декабря')).toBeOnTheScreen()
    expect(within(first).getByText('SQL JOIN')).toBeOnTheScreen()
    expect(within(first).getByText('практика · Базы данных · ИС-21 · ауд. А-305')).toBeOnTheScreen()

    const second = screen.getByTestId('lesson-lesson-2')
    expect(within(second).getByText('11:00')).toBeOnTheScreen()
    expect(within(second).getByText('практика · Анализ данных · ПИ-22 · ауд. Б-204')).toBeOnTheScreen()
    expect(screen.getByText('2 занятия')).toBeOnTheScreen()
  })

  it('asks the server for the chosen period', async () => {
    const { requests } = stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/schedule': { body: { lessons: LESSONS_TODAY } } })
    const user = userEvent.setup()
    await renderRouter('./src/app', { initialUrl: '/schedule' })
    await screen.findByTestId('lesson-lesson-1')

    await user.press(screen.getByRole('tab', { name: 'Неделя' }))
    await waitFor(() => expect(requests.some(r => r.path === '/api/schedule?period=week')).toBe(true))
    expect(requests.some(r => r.path === '/api/schedule?period=today')).toBe(true)
  })

  it('says when there are no lessons in the period', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/schedule': { body: { lessons: [] } } })
    await renderRouter('./src/app', { initialUrl: '/schedule' })

    expect(await screen.findByText('На этот период занятий нет')).toBeOnTheScreen()
    expect(screen.getByText('Попробуйте другой период.')).toBeOnTheScreen()
  })

  it('shows the server sentence when the request fails and offers «Повторить»', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/schedule': apiError(500, 'internal_error', 'Внутренняя ошибка сервера. Повторите запрос позже.'),
    })
    await renderRouter('./src/app', { initialUrl: '/schedule' })

    expect(await screen.findByText('Не удалось загрузить расписание')).toBeOnTheScreen()
    expect(screen.getByText('Внутренняя ошибка сервера. Повторите запрос позже.')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeOnTheScreen()
  })

  it('says the schedule service is down on 503 source_unavailable', async () => {
    stubServer({
      ...SIGNED_IN_ROUTES,
      'GET /api/schedule': apiError(503, 'source_unavailable', 'Источник данных временно недоступен.'),
    })
    await renderRouter('./src/app', { initialUrl: '/schedule' })

    expect(await screen.findByText('Расписание сейчас недоступно')).toBeOnTheScreen()
  })

  it('shows the stand time and the model status in the header', async () => {
    stubServer({ ...SIGNED_IN_ROUTES, 'GET /api/schedule': { body: { lessons: LESSONS_TODAY } } })
    await renderRouter('./src/app', { initialUrl: '/schedule' })

    expect(await screen.findByText('среда, 2 декабря, 08:00 · модель: офлайн-режим')).toBeOnTheScreen()
  })
})
