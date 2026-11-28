// Short names for the response types of the HTTP API. The shapes are generated from the
// backend's /openapi.json into schema.d.ts by `npm run api:types`; never edit that file by hand.
import type { components } from './schema'

type Schemas = components['schemas']

export type AgentReply = Schemas['AgentReply']
export type AuditRecord = Schemas['AuditRecord']
export type AuditResponse = Schemas['AuditResponse']
export type ChatRequest = Schemas['ChatRequest']
export type ConfirmResult = Schemas['ConfirmResult']
export type CourseInfo = Schemas['CourseInfo']
export type DocumentContent = Schemas['DocumentContent']
export type DocumentInfo = Schemas['DocumentInfo']
export type DocumentPut = Schemas['DocumentPut']
export type DocumentsResponse = Schemas['DocumentsResponse']
export type Draft = Schemas['Draft']
export type DraftKind = Schemas['DraftKind']
export type DraftPatch = Schemas['DraftPatch']
export type DraftVersion = Schemas['DraftVersion']
export type DraftsResponse = Schemas['DraftsResponse']
export type Flags = Schemas['Flags']
export type FlagsRequest = Schemas['FlagsRequest']
export type FlagsResponse = Schemas['FlagsResponse']
export type Lesson = Schemas['Lesson']
export type LessonsResponse = Schemas['LessonsResponse']
export type LoginRequest = Schemas['LoginRequest']
export type LoginResponse = Schemas['LoginResponse']
export type MeResponse = Schemas['MeResponse']
export type Preview = Schemas['PublicationPreview']
export type PreviewStatus = Schemas['PreviewStatus']
export type Publication = Schemas['Publication']
export type PublicationsResponse = Schemas['PublicationsResponse']
export type Section = Schemas['Section']
export type SourceRef = Schemas['SourceRef']
export type StatusResponse = Schemas['StatusResponse']
export type TeacherInfo = Schemas['TeacherInfo']
export type TraceStep = Schemas['TraceStep']

/** `GET /api/health` is declared as a plain dict in the backend, so its shape is written here. */
export interface Health {
  status: string
  /** Stand time, ISO 8601 with the stand's UTC offset. */
  now: string
}

/** Periods accepted by `GET /api/schedule`. */
export type SchedulePeriod = 'today' | 'tomorrow' | 'week' | 'next'

/** The error body every failed response carries. */
export interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> }
}
