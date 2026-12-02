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

function notify() {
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

/** What the chat screen renders from: the conversation on view and its composer. */
export interface ChatDraft {
  /** The conversation on view; `NEW_CONVERSATION` for one not started yet. */
  thread: string
  /** The composer's text in that conversation. */
  text: string
  /** The course chosen for that conversation; null lets the server tell it by the message. */
  courseId: string | null
  /** The work attached to the next message. */
  work: AttachedWork | null
}

function read(): ChatDraft {
  const thread = shownThread()
  return { thread, text: composerText(thread), courseId: chosenCourse(thread), work: attachedWork() }
}

let snapshot: ChatDraft = { thread: NEW_CONVERSATION, text: '', courseId: null, work: null }

/** The same object until one of its values changes, as `useSyncExternalStore` requires. */
function getSnapshot(): ChatDraft {
  const next = read()
  const isSame = next.thread === snapshot.thread && next.text === snapshot.text
    && next.courseId === snapshot.courseId && next.work === snapshot.work
  if (!isSame) snapshot = next
  return snapshot
}

/**
 * The chat's draft as a snapshot React knows about: render from this, never from the readers
 * below, so a render stays pure and the React Compiler may cache it. The readers are for event
 * handlers, effects and `onReply`, which run outside render.
 */
export function useChatDraft(): ChatDraft {
  return useSyncExternalStore(subscribe, getSnapshot)
}

export const shownThread = (): string => recallEdit<string>(THREAD) ?? NEW_CONVERSATION
export const showThread = (thread: string) => keep(THREAD, thread)

export const composerText = (thread: string): string => recallEdit<string>(textKey(thread)) ?? ''
export const setComposerText = (thread: string, text: string) => keep(textKey(thread), text)

export const attachedWork = (): AttachedWork | null => recallEdit<AttachedWork>(ATTACHMENT) ?? null
export const attachWork = (work: AttachedWork | null) => keep(ATTACHMENT, work)

export const chosenCourse = (thread: string): string | null => recallEdit<string>(courseKey(thread)) ?? null
export const chooseCourse = (thread: string, courseId: string | null) => keep(courseKey(thread), courseId)
