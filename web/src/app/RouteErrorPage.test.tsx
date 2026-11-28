import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderRoutes } from '../test/render'

function Broken(): never {
  throw new Error('render failed')
}

describe('RouteErrorPage', () => {
  it('shows a Russian message with a way out instead of the router default page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderRoutes([{ path: '/', element: <Broken /> }], '/')

    expect(await screen.findByRole('heading', { name: 'На этом экране что-то пошло не так' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Обновить страницу' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'На главную' })).toBeInTheDocument()
    expect(screen.queryByText(/Unexpected Application Error/i)).not.toBeInTheDocument()
  })
})
