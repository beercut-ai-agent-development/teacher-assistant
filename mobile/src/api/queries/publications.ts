// The journal of publications, one preview, and the confirmation or cancellation of a preview.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '../client'
import type { ConfirmResult, Preview, PublicationsResponse } from '../types'
import { draftKeys } from './drafts'

export const publicationKeys = {
  all: ['publications'] as const,
  /** Every preview the app has read: a turn of the conversation may have settled any of them. */
  previews: ['previews'] as const,
  preview: (id: string) => ['previews', id] as const,
}

const previewPath = (id: string) => `/api/previews/${encodeURIComponent(id)}`

export function usePublications(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: publicationKeys.all,
    queryFn: () => api.get<PublicationsResponse>('/api/publications'),
    enabled: options.enabled ?? true,
  })
}

/** `GET /api/previews/{id}`: the preview as the server keeps it, with its status. */
export function usePreview(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: publicationKeys.preview(id),
    queryFn: () => api.get<Preview>(previewPath(id)),
    enabled: options.enabled ?? true,
  })
}

/** `POST /api/previews/{id}/confirm`. A repeated confirmation returns `created: false` and the same record. */
export function useConfirmPreview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (previewId: string) => api.post<ConfirmResult>(`${previewPath(previewId)}/confirm`),
    onSettled: (_result, _error, previewId) => {
      void queryClient.invalidateQueries({ queryKey: publicationKeys.all })
      void queryClient.invalidateQueries({ queryKey: draftKeys.all })
      // The server's state of the preview changed too (confirmed or stale); whoever shows it reads it again.
      void queryClient.invalidateQueries({ queryKey: publicationKeys.preview(previewId) })
    },
  })
}

/** `POST /api/previews/{id}/cancel`: the preview is cancelled, nothing is published. */
export function useCancelPreview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (previewId: string) => api.post<Preview>(`${previewPath(previewId)}/cancel`),
    onSuccess: preview => {
      queryClient.setQueryData(publicationKeys.preview(preview.id), preview)
    },
  })
}
