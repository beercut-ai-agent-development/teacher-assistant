// How a line that appears on its own (an error, a result) reaches a screen reader: one channel per
// platform. On iOS VoiceOver ignores live regions and reads the alert role only once the line has
// the focus, so the line is announced. On Android TalkBack reads the line's live region, so it is
// not announced as well: it would be said twice. Announcements wait their turn: two lines that
// appear together (the stand's switches and its quota failing at once) are both heard, where a
// second announcement would cut the first off.
import { NavigationContext } from 'expo-router/react-navigation'
import { use, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/** Tells VoiceOver `message`, after what it is saying. Nothing on Android: the line's live region tells TalkBack. */
export function announce(message: string) {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true })
}

/**
 * Tells VoiceOver `message` when it appears and when its words change; not on later renders, nor
 * while the line stays in the same words. Pass nothing while there is no line. The line itself
 * carries an `accessibilityLiveRegion` for Android.
 *
 * `asked` counts the teacher's own presses that end in this line at once (a second «Сохранить»
 * that meets the same field error): each new count tells the line again, in the same words too.
 *
 * The native tabs keep all four tabs mounted, so a screen that is not shown (another tab, a screen
 * under a pushed one) keeps its line to itself and tells it when it is shown.
 */
export function useAnnouncement(message: string | null | undefined | false, asked?: number) {
  const navigation = use(NavigationContext)
  const untold = useRef<string | null>(null)
  useEffect(() => {
    untold.current = null
    if (!message) return
    if (navigation && !navigation.isFocused()) untold.current = message
    else announce(message)
  }, [message, asked, navigation])
  useEffect(() => navigation?.addListener('focus', () => {
    if (untold.current) announce(untold.current)
    untold.current = null
  }), [navigation])
}

/**
 * «Повторить» beside a line that stays on the screen while the read runs again (a failed read
 * keeps its error meanwhile, `src/api/query-client.ts`). `retry(run)` runs the teacher's action and
 * remembers the failure she asked over. Until a new failure takes its place her action has no
 * answer yet: `isAsked` is true and the line is not told (pass `isAsked ? null : message`). The new
 * failure is her answer and is told, in the same words too. A read she did not ask for that fails
 * in the same words leaves the line as it was, and it is not told again.
 */
export function useRetry(failure: unknown) {
  const [askedOver, setAskedOver] = useState<{ failure: unknown } | null>(null)
  return {
    isAsked: askedOver !== null && askedOver.failure === failure,
    retry: (run: () => void) => {
      setAskedOver({ failure })
      run()
    },
  }
}

/** A title and its sentence, said as one: «Не сохранено. Внутренняя ошибка сервера.» */
export function spoken(title: string, description?: string | null): string {
  if (!description) return title
  return /[.!?…]$/.test(title) ? `${title} ${description}` : `${title}. ${description}`
}
