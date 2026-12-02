// The signed-in teacher. The token is kept in SecureStore (the keychain) and mirrored into the API
// client in memory; the teacher's name is kept beside it so a cold start needs no round trip.
// A 401 from any request ends the session here, in one place, never per screen.
import { useQueryClient } from '@tanstack/react-query'
import * as SecureStore from 'expo-secure-store'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { api, clearDownloads, getAuthToken, setAuthToken, setUnauthorizedHandler } from '@/api/client'
import { sessionKeys } from '@/api/queries'
import { claimEdits } from '@/lib/unsavedEdits'
import type { LoginRequest, LoginResponse, TeacherInfo } from '@/api/types'

export const TOKEN_KEY = 'kafedra.session.token'
export const TEACHER_KEY = 'kafedra.session.teacher'

export interface Session {
  /** The bearer token, or null when signed out. */
  token: string | null
  teacher: TeacherInfo | null
  /** True until the stored token has been read; the splash stays up meanwhile. */
  isRestoring: boolean
  /** Signs in as a demo role (`teacher-demo`, `teacher-guest`); the code is sent only when given. */
  signIn: (role: string, code?: string) => Promise<LoginResponse>
  signOut: () => void
}

const SessionContext = createContext<Session | null>(null)

function parseTeacher(raw: string | null): TeacherInfo | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as TeacherInfo
  } catch {
    return null
  }
}

async function forget() {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(TEACHER_KEY).catch(() => undefined),
  ])
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [token, setToken] = useState<string | null>(null)
  const [teacher, setTeacher] = useState<TeacherInfo | null>(null)
  const [isRestoring, setIsRestoring] = useState(true)
  // A sign-in that finished while the stored token was still being read must win over it.
  const signedInDuringRestore = useRef(false)
  // The keychain delete of the last sign-out; a sign-in waits for it, or a late delete would
  // erase the token it has just written.
  const forgetting = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let alive = true
    Promise.all([SecureStore.getItemAsync(TOKEN_KEY), SecureStore.getItemAsync(TEACHER_KEY)])
      .then(([storedToken, storedTeacher]) => {
        if (!alive || signedInDuringRestore.current || !storedToken) return
        const restored = parseTeacher(storedTeacher)
        // Unsaved text belongs to its teacher: another teacher's is dropped here, not in a render.
        if (restored) claimEdits(restored.id)
        setAuthToken(storedToken)
        setToken(storedToken)
        setTeacher(restored)
      })
      .catch(() => {
        // An unreadable keychain entry means signed out.
      })
      .finally(() => {
        if (alive) setIsRestoring(false)
      })
    return () => {
      alive = false
    }
  }, [])

  const signOut = useCallback(() => {
    setAuthToken(null)
    setToken(null)
    setTeacher(null)
    forgetting.current = forget()
    // Server state and saved files belong to the teacher who signed out.
    queryClient.removeQueries({ predicate: query => query.queryKey[0] !== 'health' })
    clearDownloads()
  }, [queryClient])

  const signIn = useCallback(
    async (role: string, code?: string) => {
      const body: LoginRequest = { teacher_id: role }
      if (code) body.access_code = code
      const response = await api.post<LoginResponse>('/api/auth/demo-login', body)
      signedInDuringRestore.current = true
      await forgetting.current
      await SecureStore.setItemAsync(TOKEN_KEY, response.token)
      await SecureStore.setItemAsync(TEACHER_KEY, JSON.stringify(response.teacher))
      claimEdits(response.teacher.id)
      setAuthToken(response.token)
      queryClient.setQueryData(sessionKeys.me, { teacher: response.teacher, courses: response.courses })
      setToken(response.token)
      setTeacher(response.teacher)
      return response
    },
    [queryClient],
  )

  useEffect(() => {
    // A 401 signs out only the session that sent the request: a late answer to a request made
    // under an earlier token must not end a session that has just started.
    setUnauthorizedHandler(sentToken => {
      if (sentToken === getAuthToken()) signOut()
    })
    return () => setUnauthorizedHandler(null)
  }, [signOut])

  const value = useMemo<Session>(
    () => ({ token, teacher, isRestoring, signIn, signOut }),
    [token, teacher, isRestoring, signIn, signOut],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside SessionProvider')
  return session
}
