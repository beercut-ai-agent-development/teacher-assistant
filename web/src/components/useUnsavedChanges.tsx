// Leaving an editor with unsaved changes asks first: a route change (router blocker), the editor's
// own «Отменить правку» (`guard`), and closing the tab (`beforeunload`). `useDiscardGuard` is the
// question alone, for a change of state around an editor (the conversation's desk panel closing
// or showing something else); a router has one blocker, which the editor itself holds.
import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'

interface Blocked {
  isBlocked: boolean
  reset: () => void
  proceed: () => void
}

const NOT_BLOCKED: Blocked = { isBlocked: false, reset: () => {}, proceed: () => {} }

function useAskBeforeDiscard(isDirty: boolean, blocked: Blocked) {
  const [pending, setPending] = useState<(() => void) | null>(null)

  /** Runs `action` at once, or after the teacher agrees to drop the changes. */
  const guard = (action: () => void) => {
    if (isDirty) setPending(() => action)
    else action()
  }

  const isOpen = blocked.isBlocked || pending !== null
  const stay = () => {
    if (blocked.isBlocked) blocked.reset()
    setPending(null)
  }
  const leave = () => {
    if (blocked.isBlocked) blocked.proceed()
    pending?.()
    setPending(null)
  }

  const dialog = (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={open => !open && stay()}
      title="Уйти без сохранения?"
      description="Правка не сохранена. Если уйти сейчас, изменения пропадут."
      actionLabel="Уйти без сохранения"
      cancelLabel="Остаться"
      onAction={leave}
      width={420}
    />
  )
  return { guard, dialog }
}

/** The question before dropping unsaved changes, for changes of state only (no router blocker). */
export function useDiscardGuard(isDirty: boolean) {
  return useAskBeforeDiscard(isDirty, NOT_BLOCKED)
}

export function useUnsavedChanges(isDirty: boolean) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  return useAskBeforeDiscard(isDirty, {
    isBlocked: blocker.state === 'blocked',
    reset: () => blocker.reset?.(),
    proceed: () => blocker.proceed?.(),
  })
}
