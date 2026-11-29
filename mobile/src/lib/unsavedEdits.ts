// Text the teacher is typing into an editor, kept outside the screen. A 401 unmounts every
// signed-in screen; when the same teacher signs in again, the editor opens with the text they had
// typed (and says so). Memory only: nothing is written to disk, and «Выйти» or another teacher
// signing in drops it.
let owner: string | null = null
const edits = new Map<string, unknown>()

/** Drops everything when a different teacher signs in; call with the signed-in teacher's id. */
export function claimEdits(teacherId: string) {
  if (owner !== null && teacherId !== owner) edits.clear()
  owner = teacherId
}

export function rememberEdit<T>(key: string, value: T) {
  edits.set(key, value)
}

export function recallEdit<T>(key: string): T | undefined {
  return edits.get(key) as T | undefined
}

export function forgetEdit(key: string) {
  edits.delete(key)
}

export function forgetAllEdits() {
  edits.clear()
  owner = null
}
