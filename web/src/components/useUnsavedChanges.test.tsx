import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@astryxdesign/core/Button'
import { AppProviders } from '../app/providers'
import { useDiscardGuard, type EditState } from './useUnsavedChanges'

function Probe({ state, onLeave }: { state: EditState; onLeave: () => void }) {
  const { guard, dialog } = useDiscardGuard(state)
  return (
    <>
      <Button label="Уйти" onClick={() => guard(onLeave)} />
      {dialog}
    </>
  )
}

describe('useDiscardGuard', () => {
  it('closes the open question when the changes stop being unsaved and carries out the held request once', async () => {
    const user = userEvent.setup()
    const onLeave = vi.fn()
    const { rerender } = render(
      <AppProviders>
        <Probe state="dirty" onLeave={onLeave} />
      </AppProviders>,
    )
    await user.click(screen.getByRole('button', { name: 'Уйти' }))
    expect(await screen.findByRole('alertdialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument()
    expect(onLeave).not.toHaveBeenCalled()

    rerender(
      <AppProviders>
        <Probe state="clean" onLeave={onLeave} />
      </AppProviders>,
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onLeave).toHaveBeenCalledTimes(1)
  })
})
