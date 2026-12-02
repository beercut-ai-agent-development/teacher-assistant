// The journal of publications and the confirmation or cancellation of a prepared preview.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import type { ConfirmResult, Preview, PublicationsResponse } from '../types'
import { draftKeys } from './drafts'

export const publicationKeys = {
  all: ['publications'] as const,
  previews: ['previews'] as const,
  preview: (id: string) => ['previews', id] as const,
}

export function usePublications(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: publicationKeys.all,
    queryFn: () => api.get<PublicationsResponse>('/api/publications'),
    enabled: options.enabled ?? true,
  })
}

/** `POST /api/previews/{id}/confirm`. A repeated confirmation returns `created: false` and the same record. */
export function useConfirmPreview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (previewId: string) =>
      api.post<ConfirmResult>(`/api/previews/${encodeURIComponent(previewId)}/confirm`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: publicationKeys.all })
      void queryClient.invalidateQueries({ queryKey: draftKeys.all })
      void queryClient.invalidateQueries({ queryKey: publicationKeys.previews })
    },
  })
}

/** `POST /api/previews/{id}/cancel`: the preview is cancelled, nothing is published. */
export function useCancelPreview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (previewId: string) => api.post<Preview>(`/api/previews/${encodeURIComponent(previewId)}/cancel`),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: publicationKeys.previews }),
  })
}
