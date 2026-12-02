import { useQuery } from '@tanstack/react-query'

import { api } from '../client'
import type { LessonsResponse, SchedulePeriod } from '../types'

export interface ScheduleFilter {
  period: SchedulePeriod
  courseId: string | null
  groupId: string | null
}

export const scheduleKeys = {
  all: ['schedule'] as const,
  list: (filter: ScheduleFilter) => ['schedule', filter] as const,
}

export function scheduleQueryString({ period, courseId, groupId }: ScheduleFilter): string {
  const params = [`period=${encodeURIComponent(period)}`]
  if (courseId) params.push(`course_id=${encodeURIComponent(courseId)}`)
  if (groupId) params.push(`group_id=${encodeURIComponent(groupId)}`)
  return params.join('&')
}

export function useSchedule(filter: ScheduleFilter) {
  return useQuery({
    queryKey: scheduleKeys.list(filter),
    queryFn: () => api.get<LessonsResponse>(`/api/schedule?${scheduleQueryString(filter)}`),
  })
}
