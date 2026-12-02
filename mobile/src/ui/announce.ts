// How a line that appears on its own (an error, a result) reaches a screen reader: one channel per
// platform. On iOS VoiceOver ignores live regions and reads the alert role only once the line has
// the focus, so the line is announced. On Android TalkBack reads the line's live region, so it is
// not announced as well: it would be said twice.
import { useEffect } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/** Tells VoiceOver `message` now. Nothing on Android: the live region of the line tells TalkBack. */
export function announce(message: string) {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message)
}

/**
 * Tells VoiceOver `message` when it appears and when its words change; not on later renders, nor
 * while the line stays in the same words. Pass nothing while there is no line. The line itself
 * carries an `accessibilityLiveRegion` for Android.
 */
export function useAnnouncement(message: string | null | undefined | false) {
  useEffect(() => {
    if (message) announce(message)
  }, [message])
}

/** A title and its sentence, said as one: «Не сохранено. Внутренняя ошибка сервера.» */
export function spoken(title: string, description?: string | null): string {
  if (!description) return title
  return /[.!?…]$/.test(title) ? `${title} ${description}` : `${title}. ${description}`
}
