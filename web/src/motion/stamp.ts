// The stamp «Опубликовано» presses in once per confirmation: it lands slightly large and settles,
// like a rubber stamp on paper. With reduced motion it is a plain short fade. A publication that
// was shown before (a card mounted again, a preview the server reports as already confirmed)
// appears at once.
import { useLayoutEffect, type RefObject } from 'react'
import { animate } from 'motion'
import { usePrefersReducedMotion } from './useMediaPreference'

/** The longest anything runs under reduced motion: a short opacity fade. */
export const SHORT_FADE_S = 0.15

const PRESS_S = 0.32

/** Publications whose stamp has already pressed in during this session. */
const pressed = new Set<string>()

/**
 * Presses the stamp on `ref` in for `stampKey` (a publication id) once. A null key shows it
 * at once: the stamp marks the teacher's own confirmation, not every view of a published record.
 */
export function useStampEntrance(ref: RefObject<HTMLElement | null>, stampKey: string | null) {
  const isReduced = usePrefersReducedMotion()
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !stampKey || pressed.has(stampKey)) return
    // Before the first paint, so the stamp never shows at rest before it presses in.
    const controls = isReduced
      ? animate(element, { opacity: [0, 1] }, { duration: SHORT_FADE_S, ease: 'linear' })
      : animate(element, { opacity: [0, 1], scale: [1.08, 1] }, { duration: PRESS_S, ease: [0.2, 0.9, 0.3, 1] })
    // Remembered when it has run: under StrictMode the effect runs twice and the second run plays it.
    void controls.finished.then(() => pressed.add(stampKey))
    return () => controls.complete()
  }, [isReduced, ref, stampKey])
}
