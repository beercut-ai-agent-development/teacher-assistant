// Drafts: the list, one draft, its versions, edits and the preparation of a publication.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '../client'
import type { Draft, DraftKind, DraftPatch, DraftsResponse, DraftVersionsResponse, Preview } from '../types'

export const draftKeys = {
  all: ['drafts'] as const,
  list: (kind: DraftKind | null) => ['drafts', 'list', kind] as const,
  detail: (id: string) => ['drafts', 'detail', id] as const,
  versions: (id: string) => ['drafts', 'versions', id] as const,
  /** The id of the last preview prepared for the draft in this session (client state, never fetched). */
  lastPreview: (id: string) => ['drafts', 'last-preview', id] as const,
}

const draftPath = (id: string) => `/api/drafts/${encodeURIComponent(id)}`

export function useDrafts(kind: DraftKind | null = null) {
  return useQuery({
    queryKey: draftKeys.list(kind),
    queryFn: () => api.get<DraftsResponse>(kind ? `/api/drafts?kind=${kind}` : '/api/drafts'),
  })
}

export function useDraft(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: draftKeys.detail(id),
    queryFn: () => api.get<Draft>(draftPath(id)),
    enabled: options.enabled ?? true,
  })
}

/** Every version of the draft, newest first, as the server returns them. */
export function useDraftVersions(id: string) {
  return useQuery({
    queryKey: draftKeys.versions(id),
    queryFn: () => api.get<DraftVersionsResponse>(`${draftPath(id)}/versions`),
  })
}

/**
 * `PATCH /api/drafts/{id}` with only the changed fields; `deadline: null` clears the deadline. A
 * saved change makes a new version, and the server marks a pending preview of the old one stale,
 * so the previews are read again.
 */
export function usePatchDraft(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: DraftPatch) => api.patch<Draft>(draftPath(id), patch),
    onSuccess: draft => {
      queryClient.setQueryData(draftKeys.detail(id), draft)
      void queryClient.invalidateQueries({ queryKey: draftKeys.versions(id) })
      void queryClient.invalidateQueries({ queryKey: ['drafts', 'list'] })
      void queryClient.invalidateQueries({ queryKey: ['previews'] })
    },
  })
}

/** `POST /api/drafts/{id}/preview`: the server checks the draft and prepares a preview. Nothing is published. */
export function usePreparePreview(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<Preview>(`${draftPath(id)}/preview`),
    onSuccess: preview => {
      queryClient.setQueryData(['previews', preview.id], preview)
      queryClient.setQueryData(draftKeys.lastPreview(id), preview.id)
    },
  })
}
