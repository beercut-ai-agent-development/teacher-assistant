// WebGL for the assistant's orb: whether the browser can draw it at all, and the one live canvas a
// page may hold. A second orb that asks while the first still draws gets the static disc until
// the first lets go (the hero and the thinking orb never overlap; this makes it a rule, not luck).
import { useEffect, useSyncExternalStore } from 'react'

let support: boolean | null = null

/** WebGL2 once per page load; the probe's context is released at once. */
export function canUseWebGL(): boolean {
  if (support !== null) return support
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    support = Boolean(gl)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    support = false
  }
  return support
}

let owner: symbol | null = null
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * True while this component holds the page's one live canvas. `want` false gives it up. Claimed
 * in an effect, so an orb that unmounts in the same commit hands it over before the new one asks.
 */
export function useWebGLSlot(id: symbol, want: boolean): boolean {
  const current = useSyncExternalStore(subscribe, () => owner, () => null)
  useEffect(() => {
    if (!want) return
    const claim = () => {
      if (owner !== null) return
      owner = id
      notify()
    }
    claim()
    // Waits for the slot if another orb holds it.
    const stopWaiting = subscribe(claim)
    return () => {
      stopWaiting()
      if (owner === id) {
        owner = null
        notify()
      }
    }
  }, [id, want])
  return want && current === id
}
