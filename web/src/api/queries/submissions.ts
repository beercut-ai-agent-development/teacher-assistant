// Student works the teacher uploaded: the list, one work with its text, and the upload.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import type { Submission, SubmissionInfo, SubmissionsResponse } from '../types'

/** The server's limit for one work: UTF-8 text of at most 64 KiB. */
export const SUBMISSION_MAX_BYTES = 64 * 1024

export const submissionKeys = {
  all: ['submissions'] as const,
  list: ['submissions', 'list'] as const,
  detail: (id: string) => ['submissions', 'detail', id] as const,
}

export function useSubmissions(enabled = true) {
  return useQuery({
    queryKey: submissionKeys.list,
    enabled,
    queryFn: () => api.get<SubmissionsResponse>('/api/submissions'),
  })
}

export function useSubmission(id: string | null) {
  return useQuery({
    queryKey: submissionKeys.detail(id ?? ''),
    queryFn: () => api.get<Submission>(`/api/submissions/${encodeURIComponent(id ?? '')}`),
    enabled: Boolean(id),
  })
}

export type SubmissionUpload = { file: File } | { text: string; name?: string }

/** `POST /api/submissions`: a file goes as multipart, pasted text as JSON. */
export function useUploadSubmission() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (upload: SubmissionUpload) => {
      if ('file' in upload) {
        const form = new FormData()
        form.append('file', upload.file, upload.file.name)
        return api.post<SubmissionInfo>('/api/submissions', form)
      }
      return api.post<SubmissionInfo>('/api/submissions', upload.name ? upload : { text: upload.text })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list })
    },
  })
}
