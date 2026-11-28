// Leaving an editor with unsaved changes asks first: a route change (router blocker), the editor's
// own «Отменить правку» (`guard`), and closing the tab (`beforeunload`).
import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'

export function useUnsavedChanges(isDirty: boolean) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && currentLocation.pathname !== nextLocation.pathname)
  const [pending, setPending] = useState<(() => void) | null>(null)

  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  /** Runs `action` at once, or after the teacher agrees to drop the changes. */
  const guard = (action: () => void) => {
    if (isDirty) setPending(() => action)
    else action()
  }

  const isOpen = blocker.state === 'blocked' || pending !== null
  const stay = () => {
    if (blocker.state === 'blocked') blocker.reset()
    setPending(null)
  }
  const leave = () => {
    if (blocker.state === 'blocked') blocker.proceed()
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
