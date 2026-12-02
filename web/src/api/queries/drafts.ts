// Drafts: the list, one draft, its versions, edits and the preparation of a publication.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import type { Draft, DraftKind, DraftPatch, DraftsResponse, DraftVersionsResponse, Preview } from '../types'

export const draftKeys = {
  all: ['drafts'] as const,
  list: (kind: DraftKind | null) => ['drafts', 'list', kind] as const,
  detail: (id: string) => ['drafts', 'detail', id] as const,
  versions: (id: string) => ['drafts', 'versions', id] as const,
}

export function useDrafts(kind: DraftKind | null = null) {
  return useQuery({
    queryKey: draftKeys.list(kind),
    queryFn: () => api.get<DraftsResponse>(kind ? `/api/drafts?kind=${kind}` : '/api/drafts'),
  })
}

export function useDraft(id: string, enabled = true) {
  return useQuery({
    queryKey: draftKeys.detail(id),
    enabled,
    queryFn: () => api.get<Draft>(`/api/drafts/${encodeURIComponent(id)}`),
  })
}

/** Every version of the draft, newest first, as the server returns them. */
export function useDraftVersions(id: string) {
  return useQuery({
    queryKey: draftKeys.versions(id),
    queryFn: () => api.get<DraftVersionsResponse>(`/api/drafts/${encodeURIComponent(id)}/versions`),
  })
}

/** `PATCH /api/drafts/{id}` with only the changed fields; `deadline: null` clears the deadline. */
export function usePatchDraft(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: DraftPatch) => api.patch<Draft>(`/api/drafts/${encodeURIComponent(id)}`, patch),
    onSuccess: draft => {
      queryClient.setQueryData(draftKeys.detail(id), draft)
      void queryClient.invalidateQueries({ queryKey: draftKeys.versions(id) })
      void queryClient.invalidateQueries({ queryKey: ['drafts', 'list'] })
    },
  })
}

/** `POST /api/drafts/{id}/preview`: the server checks the draft and prepares a preview. Nothing is published. */
export function usePreparePreview(id: string) {
  return useMutation({
    mutationFn: () => api.post<Preview>(`/api/drafts/${encodeURIComponent(id)}/preview`),
  })
}
