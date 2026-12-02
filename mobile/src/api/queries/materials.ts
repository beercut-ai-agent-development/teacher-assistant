// Course materials: the list of documents, one document's Markdown, and its replacement.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '../client'
import type { AnchorsResponse, DocumentContent, DocumentPut, DocumentsResponse } from '../types'

export const materialKeys = {
  all: ['materials'] as const,
  list: ['materials', 'list'] as const,
  document: (courseId: string, slug: string) => ['materials', 'document', courseId, slug] as const,
}

const documentPath = (courseId: string, slug: string) =>
  `/api/materials/${encodeURIComponent(courseId)}/${encodeURIComponent(slug)}`

export function useMaterials() {
  return useQuery({
    queryKey: materialKeys.list,
    queryFn: () => api.get<DocumentsResponse>('/api/materials'),
  })
}

export function useMaterial(courseId: string, slug: string) {
  return useQuery({
    queryKey: materialKeys.document(courseId, slug),
    queryFn: () => api.get<DocumentContent>(documentPath(courseId, slug)),
  })
}

export interface PutMaterial {
  courseId: string
  slug: string
  body: DocumentPut
}

/**
 * `PUT /api/materials/{course}/{slug}` replaces the whole document. The answer lists the new
 * section anchors; nothing here needs them: the sent text is shown at once and the document and
 * the list are read again from the server.
 */
export function usePutMaterial() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ courseId, slug, body }: PutMaterial) => api.put<AnchorsResponse>(documentPath(courseId, slug), body),
    onSuccess: (_, { courseId, slug, body }) => {
      queryClient.setQueryData<DocumentContent>(materialKeys.document(courseId, slug), previous =>
        previous ? { ...previous, markdown: body.markdown, title: body.title ?? previous.title } : previous,
      )
      void queryClient.invalidateQueries({ queryKey: materialKeys.document(courseId, slug) })
      void queryClient.invalidateQueries({ queryKey: materialKeys.list })
    },
  })
}
