// What the teacher has in the conversation outside the screen: the conversation on view, the
// composer's text per conversation, the work attached to the next message and the course chosen
// for a conversation. A 401 unmounts every signed-in screen; after the same teacher signs in again
// the chat opens where it was, with the same text. It lives in the unsaved-edits store, so it is
// per teacher (another teacher signing in starts empty) and «Выйти» drops it.
import { useSyncExternalStore } from 'react'

import type { AttachedWork } from '@/api/queries'
import { forgetEdit, recallEdit, rememberEdit } from './unsavedEdits'

/** The id of a conversation not started yet. */
export const NEW_CONVERSATION = ''

const THREAD = 'chat:thread'
const ATTACHMENT = 'chat:attachment'
const textKey = (thread: string) => `chat:text:${thread}`
const courseKey = (thread: string) => `chat:course:${thread}`

const listeners = new Set<() => void>()
let version = 0

function notify() {
  version += 1
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function keep<T>(key: string, value: T | null | undefined) {
  if (value === null || value === undefined || value === '') forgetEdit(key)
  else rememberEdit(key, value)
  notify()
}

/** Re-renders the caller whenever anything here is written. */
export function useChatDraft(): number {
  return useSyncExternalStore(subscribe, () => version)
}

export const shownThread = (): string => recallEdit<string>(THREAD) ?? NEW_CONVERSATION
export const showThread = (thread: string) => keep(THREAD, thread)

export const composerText = (thread: string): string => recallEdit<string>(textKey(thread)) ?? ''
export const setComposerText = (thread: string, text: string) => keep(textKey(thread), text)

export const attachedWork = (): AttachedWork | null => recallEdit<AttachedWork>(ATTACHMENT) ?? null
export const attachWork = (work: AttachedWork | null) => keep(ATTACHMENT, work)

export const chosenCourse = (thread: string): string | null => recallEdit<string>(courseKey(thread)) ?? null
export const chooseCourse = (thread: string, courseId: string | null) => keep(courseKey(thread), courseId)
