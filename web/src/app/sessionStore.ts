// The signed-in teacher's name and id, kept in sessionStorage beside the token (see
// api/client.ts), and readable outside React: a reply that arrives after a sign-out asks here
// whether it still belongs to the teacher on the tab.
import { tokenStore } from '../api/client'
import { sessionValue } from '../api/storage'
import type { TeacherInfo } from '../api/types'

export const TEACHER_KEY = 'kafedra.session.teacher'

export function readTeacher(): TeacherInfo | null {
  const raw = sessionValue.get(TEACHER_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as TeacherInfo
  } catch {
    return null
  }
}

/** The teacher signed in on this tab right now; null when signed out. */
export function signedInTeacherId(): string | null {
  return tokenStore.get() ? (readTeacher()?.id ?? null) : null
}
