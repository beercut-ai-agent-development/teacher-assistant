// Student works the teacher uploaded: the list, one work with its text, and the upload.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '../client'
import type { Submission, SubmissionInfo, SubmissionsResponse } from '../types'

/** The server's limit for one work: UTF-8 text of at most 64 KiB. The server decides; the app only shows the size. */
export const SUBMISSION_MAX_BYTES = 64 * 1024

export const submissionKeys = {
  all: ['submissions'] as const,
  list: ['submissions', 'list'] as const,
  detail: (id: string) => ['submissions', 'detail', id] as const,
}

export function useSubmissions() {
  return useQuery({
    queryKey: submissionKeys.list,
    queryFn: () => api.get<SubmissionsResponse>('/api/submissions'),
  })
}

export function useSubmission(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: submissionKeys.detail(id),
    queryFn: () => api.get<Submission>(`/api/submissions/${encodeURIComponent(id)}`),
    enabled: options.enabled ?? true,
  })
}

/** A picked file (React Native's `{uri, name, type}` form part) or pasted text. */
export type SubmissionUpload = { file: { uri: string; name: string; mimeType: string | null } } | { text: string; name?: string }

/** `POST /api/submissions`: a file goes as multipart, pasted text as JSON. */
export function useUploadSubmission() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (upload: SubmissionUpload) => {
      if ('file' in upload) {
        const form = new FormData()
        const { uri, name, mimeType } = upload.file
        // React Native sends a part from a file uri given as {uri, name, type}.
        form.append('file', { uri, name, type: mimeType ?? 'text/plain' } as unknown as Blob)
        return api.post<SubmissionInfo>('/api/submissions', form)
      }
      return api.post<SubmissionInfo>('/api/submissions', upload.name ? upload : { text: upload.text })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list })
    },
  })
}
