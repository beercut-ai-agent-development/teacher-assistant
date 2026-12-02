// Student works the teacher uploaded: the list, one work with its text, and the upload.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { File } from 'expo-file-system'

import { api } from '../client'
import { ApiError, SUBMISSION_TOO_LARGE_MESSAGE } from '../errors'
import type { Submission, SubmissionInfo, SubmissionsResponse } from '../types'

/**
 * The server's limit for one work: UTF-8 text of at most 64 KiB (`MAX_SUBMISSION_BYTES` in
 * app/api/routes/submissions.py). A picked file over it is refused before it is read; pasted text
 * the server decides, the paste screen showing its size.
 */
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

/** A picked file (its uri in the cache and the name the teacher saw) or pasted text. */
export type SubmissionUpload = { file: { uri: string; name: string; mimeType: string | null } } | { text: string; name?: string }

/** `POST /api/submissions`: a file goes as multipart, pasted text as JSON. */
export function useUploadSubmission() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (upload: SubmissionUpload) => {
      if ('file' in upload) {
        const file = new File(upload.file.uri)
        // Expo's fetch reads the whole file into memory to send it, only for the server to answer
        // 413: a file over the limit is refused here, from its size, with the server's sentence.
        if (file.size > SUBMISSION_MAX_BYTES) throw new ApiError(413, 'submission_too_large', SUBMISSION_TOO_LARGE_MESSAGE)
        const form = new FormData()
        // Expo's fetch, the global fetch since SDK 58, encodes a part only from a Blob such as
        // expo-file-system's `File`: React Native's {uri, name, type} object it refuses before any
        // request. The picker's copy in the cache has a generated name, so the picked one goes as
        // the `name` field, which the server prefers to the part's file name.
        form.append('name', upload.file.name)
        form.append('file', file)
        return api.post<SubmissionInfo>('/api/submissions', form)
      }
      return api.post<SubmissionInfo>('/api/submissions', upload.name ? upload : { text: upload.text })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list })
    },
  })
}
