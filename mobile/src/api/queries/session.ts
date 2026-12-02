// Server state about the stand and the signed-in teacher.
import { useQuery } from '@tanstack/react-query'

import { api } from '../client'
import type { Health, MeResponse, ModelUsage } from '../types'

export const sessionKeys = {
  health: ['health'] as const,
  me: ['me'] as const,
  modelUsage: ['model', 'usage'] as const,
}

/** Stand state and time; public, so the sign-in screen can show it too. */
export function useHealth() {
  return useQuery({
    queryKey: sessionKeys.health,
    queryFn: () => api.get<Health>('/api/health'),
    refetchInterval: 60_000,
  })
}

/** The signed-in teacher and the courses with their groups. */
export function useMe() {
  return useQuery({
    queryKey: sessionKeys.me,
    queryFn: () => api.get<MeResponse>('/api/me'),
    staleTime: 5 * 60_000,
  })
}

/** Whether the model is configured or offline, and the requests left in the quota. */
export function useModelUsage(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: sessionKeys.modelUsage,
    queryFn: () => api.get<ModelUsage>('/api/model/usage'),
    refetchInterval: 60_000,
    enabled: options.enabled ?? true,
  })
}
