// Leaving an editor with unsaved changes asks first: a route change (router blocker), the editor's
// own «Отменить правку» (`guard`), and closing the tab (`beforeunload`). `useDiscardGuard` is the
// question alone, for a change of state around an editor (the conversation's desk panel closing
// or showing something else); a router has one blocker, which the editor itself holds.
//
// The rule lives here. A request to leave while a save is in flight waits for it, without asking:
// the save lands → the request is carried out; it fails → the request is dropped and the editor stays
// with its error. The question never outlives the unsaved state: once nothing is unsaved, it closes
// and the request it held is carried out. An editor that goes away without its changes saved
// ('closed') carries nothing out: a request held for it is dropped.
import { useEffect, useRef, useState } from 'react'
import { useBlocker, type Blocker } from 'react-router'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'

/**
 * What an editor holds: nothing unsaved, unsaved changes, a save in flight, or no editor any more
 * (closed without its changes saved: its draft gone, a sign-out, the panel showing something else).
 * An editor reports 'clean' after a save only once it has rendered the save as landed, before it closes.
 */
export type EditState = 'clean' | 'dirty' | 'saving' | 'closed'

interface Blocked {
  isBlocked: boolean
  reset: () => void
  proceed: () => void
}

const NOT_BLOCKED: Blocked = { isBlocked: false, reset: () => {}, proceed: () => {} }

const isUnsaved = (state: EditState) => state === 'dirty' || state === 'saving'

function useAskBeforeDiscard(state: EditState, blocked: Blocked, hasWaitedForBlocker: boolean) {
  const [pending, setPending] = useState<{ action: () => void; hasWaited: boolean } | null>(null)
  const isHeld = blocked.isBlocked || pending !== null
  // Whether the held request was made during a save: if that save fails, it is dropped, not asked.
  // Taken when the request is made, so a failure in the same update cannot turn it into a question.
  const hasWaited = pending ? pending.hasWaited : hasWaitedForBlocker

  /** Runs `action` at once, after the save in flight lands, or after the teacher agrees to drop the changes. */
  const guard = (action: () => void) => {
    if (isUnsaved(state)) setPending({ action, hasWaited: state === 'saving' })
    else action()
  }

  const carryOut = () => {
    if (blocked.isBlocked) blocked.proceed()
    const held = pending
    setPending(null)
    held?.action()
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
    else if (state === 'closed' || (state === 'dirty' && hasWaited)) settle.current.drop()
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
  return useAskBeforeDiscard(state, NOT_BLOCKED, false)
}

export function useUnsavedChanges(state: EditState) {
  // Whether the route change being blocked was asked for during a save (see `hasWaited` above).
  const [hasWaited, setHasWaited] = useState(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const isBlocked = isUnsaved(state) && currentLocation.pathname !== nextLocation.pathname
    if (isBlocked) setHasWaited(state === 'saving')
    return isBlocked
  })

  // A blocked route change is let through or reset once. In a browser the router finishes the
  // navigation before React commits it, so a later call can still see the old `blocked` object;
  // proceeding it again throws (`unblocked -> proceeding`), and resetting it after a proceed would
  // block a browser Back that is already under way.
  const settled = useRef<Blocker | null>(null)
  const once = (act: () => void) => {
    if (settled.current === blocker) return
    settled.current = blocker
    act()
  }

  // A tab close cannot wait for a save: it warns while anything is unsaved or in flight.
  const isWarned = isUnsaved(state)
  useEffect(() => {
    if (!isWarned) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isWarned])

  return useAskBeforeDiscard(
    state,
    {
      isBlocked: blocker.state === 'blocked',
      reset: () => once(() => blocker.reset?.()),
      proceed: () => once(() => blocker.proceed?.()),
    },
    hasWaited,
  )
}
