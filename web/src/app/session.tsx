// The signed-in teacher. The token lives in sessionStorage (see api/client.ts); the teacher's
// name is kept beside it so a reload of the tab keeps the session without a round trip.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, setUnauthorizedHandler, tokenStore } from '../api/client'
import { sessionValue } from '../api/storage'
import { sessionKeys } from '../api/queries'
import type { LoginRequest, LoginResponse, TeacherInfo } from '../api/types'

const TEACHER_KEY = 'kafedra.session.teacher'

export interface Session {
  token: string | null
  teacher: TeacherInfo | null
  signIn: (teacherId: string, accessCode?: string) => Promise<LoginResponse>
  signOut: () => void
}

const SessionContext = createContext<Session | null>(null)

function readTeacher(): TeacherInfo | null {
  const raw = sessionValue.get(TEACHER_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as TeacherInfo
  } catch {
    return null
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [token, setToken] = useState<string | null>(() => tokenStore.get())
  const [teacher, setTeacher] = useState<TeacherInfo | null>(() => (tokenStore.get() ? readTeacher() : null))

  const signOut = useCallback(() => {
    tokenStore.clear()
    sessionValue.remove(TEACHER_KEY)
    setToken(null)
    setTeacher(null)
    // Server state belongs to the teacher who signed out.
    queryClient.removeQueries({ predicate: query => query.queryKey[0] !== 'health' })
  }, [queryClient])

  const signIn = useCallback(
    async (teacherId: string, accessCode?: string) => {
      const body: LoginRequest = { teacher_id: teacherId }
      if (accessCode) body.access_code = accessCode
      const response = await api.post<LoginResponse>('/api/auth/demo-login', body)
      tokenStore.set(response.token)
      sessionValue.set(TEACHER_KEY, JSON.stringify(response.teacher))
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
      if (sentToken === tokenStore.get()) signOut()
    })
    return () => setUnauthorizedHandler(null)
  }, [signOut])

  const value = useMemo<Session>(() => ({ token, teacher, signIn, signOut }), [token, teacher, signIn, signOut])
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside SessionProvider')
  return session
}
