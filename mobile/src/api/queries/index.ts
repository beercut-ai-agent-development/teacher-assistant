// TanStack Query hooks, one file per feature; a new feature adds its file, exports it here and
// adds its keys to `queryKeys`. Keys start with the feature name so a whole family can be
// invalidated with one prefix (`queryClient.invalidateQueries({ queryKey: queryKeys.schedule.all })`).
import { auditKeys } from './audit'
import { chatKeys } from './chat'
import { draftKeys } from './drafts'
import { fileKeys } from './files'
import { materialKeys } from './materials'
import { publicationKeys } from './publications'
import { scheduleKeys } from './schedule'
import { sessionKeys } from './session'
import { standKeys } from './stand'
import { submissionKeys } from './submissions'

export * from './audit'
export * from './chat'
export * from './drafts'
export * from './files'
export * from './materials'
export * from './publications'
export * from './schedule'
export * from './session'
export * from './stand'
export * from './submissions'

/** Every query key family of the app, by feature. */
export const queryKeys = {
  session: sessionKeys,
  chat: chatKeys,
  schedule: scheduleKeys,
  drafts: draftKeys,
  publications: publicationKeys,
  submissions: submissionKeys,
  files: fileKeys,
  materials: materialKeys,
  audit: auditKeys,
  stand: standKeys,
}
