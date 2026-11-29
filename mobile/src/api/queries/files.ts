// Files the assistant generated for the teacher (presentations).
import { useQuery } from '@tanstack/react-query'

import { api } from '../client'
import type { FilesResponse } from '../types'

export const fileKeys = {
  all: ['files'] as const,
}

export function useFiles() {
  return useQuery({
    queryKey: fileKeys.all,
    queryFn: () => api.get<FilesResponse>('/api/files'),
  })
}
