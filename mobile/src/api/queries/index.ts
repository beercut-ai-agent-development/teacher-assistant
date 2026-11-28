// TanStack Query hooks, one file per feature; later screens add their own file, export it here
// and add its keys to `queryKeys`. Keys start with the feature name so a whole family can be
// invalidated with one prefix (`queryClient.invalidateQueries({ queryKey: queryKeys.schedule.all })`).
import { scheduleKeys } from './schedule'
import { sessionKeys } from './session'

export * from './schedule'
export * from './session'

/** Every query key family of the app, by feature. */
export const queryKeys = {
  session: sessionKeys,
  schedule: scheduleKeys,
}
