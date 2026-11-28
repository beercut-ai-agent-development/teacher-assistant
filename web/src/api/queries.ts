// TanStack Query hooks for the server state the screens read. Keys start with the API path
// so later tasks can invalidate a whole family with one prefix.
import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import type { Health, LessonsResponse, MeResponse, SchedulePeriod } from './types'

export const queryKeys = {
  health: ['health'] as const,
  me: ['me'] as const,
  schedule: (filter: ScheduleFilter) => ['schedule', filter] as const,
}

/** Stand state and time; public, so the sign-in screen can show it too. */
export function useHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: () => api.get<Health>('/api/health'),
    refetchInterval: 60_000,
  })
}

/** The signed-in teacher and the courses with their groups. */
export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api.get<MeResponse>('/api/me'),
    staleTime: 5 * 60_000,
  })
}

export interface ScheduleFilter {
  period: SchedulePeriod
  courseId: string | null
  groupId: string | null
}

export function scheduleQueryString({ period, courseId, groupId }: ScheduleFilter): string {
  const params = new URLSearchParams({ period })
  if (courseId) params.set('course_id', courseId)
  if (groupId) params.set('group_id', groupId)
  return params.toString()
}

export function useSchedule(filter: ScheduleFilter) {
  return useQuery({
    queryKey: queryKeys.schedule(filter),
    queryFn: () => api.get<LessonsResponse>(`/api/schedule?${scheduleQueryString(filter)}`),
  })
}
