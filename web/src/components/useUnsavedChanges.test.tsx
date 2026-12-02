import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { createMemoryRouter, Link, RouterProvider } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@astryxdesign/core/Button'
import { AppProviders } from '../app/providers'
import { useDiscardGuard, useUnsavedChanges, type EditState } from './useUnsavedChanges'

function Probe({ state, onLeave }: { state: EditState; onLeave: () => void }) {
  const { guard, dialog } = useDiscardGuard(state)
  return (
    <>
      <Button label="Уйти" onClick={() => guard(onLeave)} />
      {dialog}
    </>
  )
}

function renderProbe(state: EditState, onLeave: () => void) {
  const view = render(
    <AppProviders>
      <Probe state={state} onLeave={onLeave} />
    </AppProviders>,
  )
  return {
    ...view,
    setState: (next: EditState) =>
      view.rerender(
        <AppProviders>
          <Probe state={next} onLeave={onLeave} />
        </AppProviders>,
      ),
  }
}

describe('useDiscardGuard', () => {
  it('closes the open question when the changes stop being unsaved and carries out the held request once', async () => {
    const user = userEvent.setup()
    const onLeave = vi.fn()
    const { setState } = renderProbe('dirty', onLeave)
    await user.click(screen.getByRole('button', { name: 'Уйти' }))
    expect(await screen.findByRole('alertdialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument()
    expect(onLeave).not.toHaveBeenCalled()

    setState('clean')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('holds a request made during a save without asking, and drops it when the save fails', async () => {
    const user = userEvent.setup()
    const onLeave = vi.fn()
    const { setState } = renderProbe('saving', onLeave)
    await user.click(screen.getByRole('button', { name: 'Уйти' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()

    setState('dirty')
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onLeave).not.toHaveBeenCalled()
    // Dropped, not kept: the save landing later does not carry it out.
    setState('clean')
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('drops a request made in the same update as the save failing, without asking', async () => {
    const onLeave = vi.fn()
    const { setState } = renderProbe('saving', onLeave)
    act(() => {
      screen.getByRole('button', { name: 'Уйти' }).click()
      setState('dirty')
    })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onLeave).not.toHaveBeenCalled()
  })

  it.each(['dirty', 'saving'] as const)('does not carry out a request held while %s when the editor goes away', async held => {
    const user = userEvent.setup()
    const onLeave = vi.fn()
    const { setState } = renderProbe(held, onLeave)
    await user.click(screen.getByRole('button', { name: 'Уйти' }))
    setState('closed')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(onLeave).not.toHaveBeenCalled()
    // Nothing is left held: the next request runs at once.
    await user.click(screen.getByRole('button', { name: 'Уйти' }))
    expect(onLeave).toHaveBeenCalledTimes(1)
  })
})

// An editor with a route guard on a memory router; the page around it can close it (as a draft
// that disappears, or a sign-out, would) without its changes being saved.
function Editor({ state }: { state: EditState }) {
  const { dialog } = useUnsavedChanges(state)
  return (
    <>
      <Link to="/list">К списку</Link>
      {dialog}
    </>
  )
}

function EditorPage() {
  const [state, setState] = useState<EditState>('dirty')
  const [isOpen, setIsOpen] = useState(true)
  return (
    <>
      {isOpen && <Editor state={state} />}
      <Button label="Сохраняется" onClick={() => setState('saving')} />
      <Button label="Закрыть редактор" onClick={() => setIsOpen(false)} />
      <Link to="/other">Другая страница</Link>
    </>
  )
}

function renderEditor() {
  const router = createMemoryRouter(
    [
      { path: '/edit', element: <EditorPage /> },
      { path: '/list', element: <>Список</> },
      { path: '/other', element: <>Другая</> },
    ],
    { initialEntries: ['/edit'] },
  )
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  return router
}

describe('useUnsavedChanges', () => {
  it.each([
    ['asking', false],
    ['waiting for a save', true],
  ])('does not let a held route change through when the editor goes away while %s', async (_, isSaving) => {
    const user = userEvent.setup()
    const router = renderEditor()
    if (isSaving) await user.click(screen.getByRole('button', { name: 'Сохраняется' }))
    await user.click(screen.getByRole('link', { name: 'К списку' }))
    if (!isSaving) expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    else expect(screen.queryByRole('alertdialog')).toBeNull()
    // The dialog is modal; the page closes the editor on its own (a draft gone, a sign-out).
    act(() => screen.getByRole('button', { name: 'Закрыть редактор', hidden: true }).click())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(router.state.location.pathname).toBe('/edit')
    expect(screen.queryByRole('alertdialog')).toBeNull()

    // Nothing stays blocked: the next link works.
    await user.click(screen.getByRole('link', { name: 'Другая страница' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'))
  })

  it.each([
    ['clean', false],
    ['dirty', true],
    ['saving', true],
  ] as const)('warns before the tab closes: %s → %s', (state, isPrevented) => {
    function Tab() {
      useUnsavedChanges(state)
      return null
    }
    const router = createMemoryRouter([{ path: '/', element: <Tab /> }])
    render(<RouterProvider router={router} />)
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(isPrevented)
  })
})
