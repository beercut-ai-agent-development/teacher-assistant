// The demo stand: simulated failures, the conflicting requirement and the reset of the data set.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import type { Flags, FlagsResponse, StatusResponse } from '../types'

export const standKeys = {
  flags: ['demo', 'flags'] as const,
}

export function useDemoFlags() {
  return useQuery({
    queryKey: standKeys.flags,
    queryFn: () => api.get<FlagsResponse>('/api/demo/flags'),
  })
}

export type FlagName = keyof Flags

/** `POST /api/demo/flags` with one flag; the screens that read the sources fetch again. */
export function useSetDemoFlag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ name, value }: { name: FlagName; value: boolean }) =>
      api.post<FlagsResponse>('/api/demo/flags', { [name]: value }),
    onSuccess: response => {
      queryClient.setQueryData(standKeys.flags, response)
      void queryClient.invalidateQueries({
        predicate: query => !['demo', 'health', 'me', 'model'].includes(String(query.queryKey[0])),
      })
    },
  })
}

/** `POST /api/demo/reset`: the demo set is restored and every session on the server ends. */
export function useResetDemo() {
  return useMutation({
    mutationFn: () => api.post<StatusResponse>('/api/demo/reset'),
  })
}
