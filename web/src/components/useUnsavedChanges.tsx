// Leaving an editor with unsaved changes asks first: a route change (router blocker), the editor's
// own «Отменить правку» (`guard`), and closing the tab (`beforeunload`). `useDiscardGuard` is the
// question alone, for a change of state around an editor (the conversation's desk panel closing
// or showing something else); a router has one blocker, which the editor itself holds.
//
// The rule lives here. A request to leave while a save is in flight waits for it, without asking:
// the save lands → the request is carried out; it fails → the request is dropped and the editor stays
// with its error. The question never outlives the unsaved state: once nothing is unsaved, it closes
// and the request it held is carried out.
import { useEffect, useRef, useState } from 'react'
import { useBlocker, type Blocker } from 'react-router'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'

/** What an editor holds: nothing unsaved, unsaved changes, or a save in flight. */
export type EditState = 'clean' | 'dirty' | 'saving'

interface Blocked {
  isBlocked: boolean
  reset: () => void
  proceed: () => void
}

const NOT_BLOCKED: Blocked = { isBlocked: false, reset: () => {}, proceed: () => {} }

function useAskBeforeDiscard(state: EditState, blocked: Blocked) {
  const [pending, setPending] = useState<(() => void) | null>(null)
  const isHeld = blocked.isBlocked || pending !== null
  // Whether the held request has waited for a save: if that save fails, it is dropped, not asked.
  const [hasWaited, setHasWaited] = useState(false)
  if (isHeld && state === 'saving' && !hasWaited) setHasWaited(true)
  if (!isHeld && hasWaited) setHasWaited(false)

  /** Runs `action` at once, after the save in flight lands, or after the teacher agrees to drop the changes. */
  const guard = (action: () => void) => {
    if (state === 'clean') action()
    else setPending(() => action)
  }

  const carryOut = () => {
    if (blocked.isBlocked) blocked.proceed()
    const action = pending
    setPending(null)
    action?.()
  }
  const drop = () => {
    if (blocked.isBlocked) blocked.reset()
    setPending(null)
  }

  const settle = useRef({ carryOut, drop })
  useEffect(() => {
    settle.current = { carryOut, drop }
  })
  useEffect(() => {
    if (!isHeld) return
    if (state === 'clean') settle.current.carryOut()
    else if (state === 'dirty' && hasWaited) settle.current.drop()
  }, [isHeld, state, hasWaited])

  const dialog = (
    <AlertDialog
      isOpen={isHeld && state === 'dirty' && !hasWaited}
      onOpenChange={open => !open && drop()}
      title="Уйти без сохранения?"
      description="Правка не сохранена. Если уйти сейчас, изменения пропадут."
      actionLabel="Уйти без сохранения"
      cancelLabel="Остаться"
      onAction={carryOut}
      width={420}
    />
  )
  return { guard, dialog }
}

/** The question before dropping unsaved changes, for changes of state only (no router blocker). */
export function useDiscardGuard(state: EditState) {
  return useAskBeforeDiscard(state, NOT_BLOCKED)
}

export function useUnsavedChanges(state: EditState) {
  // An editor closes when its save lands (in the same update), so it never reports 'clean' to a
  // route change it held for that save. Going away is nothing left unsaved: the held route change
  // goes on. This effect is declared before `useBlocker` so that its cleanup runs while the
  // blocker is still registered (React runs a component's cleanups in declaration order).
  const lastBlocker = useRef<Blocker | null>(null)
  useEffect(
    () => () => {
      if (lastBlocker.current?.state === 'blocked') lastBlocker.current.proceed()
    },
    [],
  )
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => state !== 'clean' && currentLocation.pathname !== nextLocation.pathname,
  )
  useEffect(() => {
    lastBlocker.current = blocker
  })

  // A tab close cannot wait for a save: it warns while anything is unsaved or in flight.
  const isUnsaved = state !== 'clean'
  useEffect(() => {
    if (!isUnsaved) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isUnsaved])

  return useAskBeforeDiscard(state, {
    isBlocked: blocker.state === 'blocked',
    reset: () => blocker.reset?.(),
    proceed: () => blocker.proceed?.(),
  })
}
