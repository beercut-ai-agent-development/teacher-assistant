// sessionStorage that never throws. When the browser blocks storage (private modes, strict
// cookie settings, sandboxed frames) the values live in memory for the life of the page.

const memory = new Map<string, string>()

function storage(): Storage | null {
  try {
    const s = window.sessionStorage
    const probe = '__kafedra_probe__'
    s.setItem(probe, probe)
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

export const sessionValue = {
  get(key: string): string | null {
    const s = storage()
    if (s) {
      try {
        return s.getItem(key)
      } catch {
        // fall through to memory
      }
    }
    return memory.get(key) ?? null
  },
  set(key: string, value: string) {
    memory.set(key, value)
    try {
      storage()?.setItem(key, value)
    } catch {
      // the in-memory copy is enough for this page
    }
  },
  /** Forgets the in-memory copies (tests start from a clean page). */
  clearMemory() {
    memory.clear()
  },
  remove(key: string) {
    memory.delete(key)
    try {
      storage()?.removeItem(key)
    } catch {
      // nothing stored there
    }
  },
}
