// What the teacher typed in the composer and the work attached to it, kept in sessionStorage
// beside the session so it survives a 401: the sign-in screen replaces the conversation, and after
// the next sign-in the composer shows the same text. The draft belongs to the teacher who typed
// it; another teacher signing in on the tab starts empty.
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { sessionValue } from '../../api/storage'

const KEY = 'kafedra.chat.composer'

const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export interface AttachedWork {
  id: string
  name: string
  size: number
}

export interface ComposerDraft {
  text: string
  attachment: AttachedWork | null
}

interface Stored extends ComposerDraft {
  teacherId: string
}

export const emptyDraft: ComposerDraft = { text: '', attachment: null }

function parseDraft(raw: string | null, teacherId: string | null): ComposerDraft {
  if (!teacherId || !raw) return emptyDraft
  try {
    const stored = JSON.parse(raw) as Partial<Stored>
    if (stored.teacherId !== teacherId) return emptyDraft
    return {
      text: typeof stored.text === 'string' ? stored.text : '',
      attachment: stored.attachment && typeof stored.attachment.id === 'string' ? stored.attachment : null,
    }
  } catch {
    return emptyDraft
  }
}

export function readDraft(teacherId: string | null): ComposerDraft {
  return parseDraft(sessionValue.get(KEY), teacherId)
}

export function writeDraft(teacherId: string | null, draft: ComposerDraft) {
  if (!teacherId) return
  if (!draft.text && !draft.attachment) sessionValue.remove(KEY)
  else {
    const stored: Stored = { teacherId, ...draft }
    sessionValue.set(KEY, JSON.stringify(stored))
  }
  notify()
}

/**
 * Puts a message that did not reach the agent back into the draft: before anything typed since,
 * so nothing is lost. The work goes back too unless another one was attached meanwhile.
 */
export function restoreUnsent(teacherId: string, text: string, attachment: AttachedWork | null) {
  const current = readDraft(teacherId)
  const typed = current.text.trim()
  writeDraft(teacherId, {
    text: typed && typed !== text.trim() ? `${text}\n${current.text}` : text,
    attachment: current.attachment ?? attachment,
  })
}

/** The teacher's draft, re-read whenever it is written (also by `restoreUnsent`). */
export function useComposerDraft(teacherId: string | null): [ComposerDraft, (draft: ComposerDraft) => void] {
  const raw = useSyncExternalStore(subscribe, () => sessionValue.get(KEY))
  // `raw` is the stored string: the draft is parsed again only when it changed.
  const draft = useMemo(() => parseDraft(raw, teacherId), [raw, teacherId])
  const set = useCallback((next: ComposerDraft) => writeDraft(teacherId, next), [teacherId])
  return [draft, set]
}
