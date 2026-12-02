// The stand's audit log: identifiers, tools, statuses and codes, never texts.
import { useQuery } from '@tanstack/react-query'

import { api } from '../client'
import type { AuditResponse } from '../types'

export const AUDIT_LIMIT = 200

export const auditKeys = {
  all: ['audit'] as const,
}

export function useAudit() {
  return useQuery({
    queryKey: auditKeys.all,
    queryFn: () => api.get<AuditResponse>(`/api/audit?limit=${AUDIT_LIMIT}`),
  })
}
