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

/** `POST /api/demo/flags` with one flag; the answer is the server's state of every flag. */
export function useSetDemoFlag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ name, value }: { name: FlagName; value: boolean }) =>
      api.post<FlagsResponse>('/api/demo/flags', { [name]: value }),
    onSuccess: response => {
      queryClient.setQueryData(standKeys.flags, response)
      // The screens that read the sources fetch again.
      void queryClient.invalidateQueries({
        predicate: query => !['demo', 'health', 'me', 'model'].includes(String(query.queryKey[0])),
      })
    },
    onError: () => {
      // The flag may or may not have changed: read the server's state again.
      void queryClient.invalidateQueries({ queryKey: standKeys.flags })
    },
  })
}

/** `POST /api/demo/reset`: the demo set is restored and every session on the server ends. */
export function useResetDemo() {
  return useMutation({
    mutationFn: () => api.post<StatusResponse>('/api/demo/reset'),
  })
}
