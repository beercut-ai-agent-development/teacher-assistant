import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { tokenStore } from '../../api/client'
import { json, renderSignedIn } from '../../test/render'

const flags = { schedule_down: false, materials_down: true, pdf_conflict: false }

describe('StandPage', () => {
  it('reads each switch from the flags and writes it back', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/stand', {
      'GET /api/demo/flags': () => json(200, { flags }),
      'POST /api/demo/flags': init => json(200, { flags: { ...flags, ...JSON.parse(String(init?.body)) } }),
    })

    const schedule = await screen.findByRole('switch', { name: 'Расписание недоступно' })
    const materials = screen.getByRole('switch', { name: 'Материалы недоступны' })
    const pdf = screen.getByRole('switch', { name: 'Требование PDF к практике 4' })
    expect(schedule).not.toBeChecked()
    expect(materials).toBeChecked()
    expect(pdf).not.toBeChecked()

    await user.click(schedule)
    await waitFor(() => expect(schedule).toBeChecked())
    await user.click(pdf)
    await waitFor(() => expect(pdf).toBeChecked())
    await user.click(materials)
    await waitFor(() => expect(materials).not.toBeChecked())

    const bodies = fetchMock.mock.calls
      .filter(([url, init]) => String(url) === '/api/demo/flags' && init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)))
    expect(bodies).toEqual([{ schedule_down: true }, { pdf_conflict: true }, { materials_down: false }])
  })

  it('asks before the reset, says what is lost, and signs the user out after it', async () => {
    const user = userEvent.setup()
    const { fetchMock } = renderSignedIn('/stand', {
      'GET /api/demo/flags': () => json(200, { flags }),
      'POST /api/demo/reset': () => json(200, { status: 'ok' }),
    })

    await user.click(await screen.findByRole('button', { name: 'Сбросить демо-набор' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/черновики, публикации, диалоги, загруженные работы и файлы/)).toBeInTheDocument()
    expect(within(dialog).getByText(/все выйдут из системы/)).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/demo/reset')).toBe(false)

    await user.click(within(dialog).getByRole('button', { name: 'Сбросить' }))

    expect(await screen.findByRole('button', { name: 'Войти' })).toBeInTheDocument()
    expect(tokenStore.get()).toBeNull()
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === '/api/demo/reset')).toHaveLength(1)
  })

  it('shows the model quota as the server returned it', async () => {
    renderSignedIn('/stand', {
      'GET /api/demo/flags': () => json(200, { flags }),
      'GET /api/model/usage': () =>
        json(200, { configured: true, offline: false, used: 12, remaining: 988, tokens: 23000, remaining_tokens: 977000 }),
    })
    expect(await screen.findByRole('status', { name: 'Запросов осталось' })).toHaveTextContent('988')
    // Only the requests left count up (the Design's counter); the tokens are a plain number.
    expect(screen.getByText('977 000')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Токенов осталось' })).toBeNull()
  })

  it('says when the model works offline', async () => {
    renderSignedIn('/stand', { 'GET /api/demo/flags': () => json(200, { flags }) })
    expect(await screen.findByText('Офлайн-режим')).toBeInTheDocument()
  })
})
