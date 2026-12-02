// Queries that see the page as a reader does. Astryx copies a field's status message into its
// persistent live region a frame later and keeps it there for about two seconds, so a plain
// `findByText(message)` finds one element or two depending on timing.
import { screen, waitFor, type SelectorMatcherOptions } from '@testing-library/react'
import { expect } from 'vitest'

const LIVE = '[data-astryx-live-region], [data-astryx-modal-live-region]'

/** Ignore Astryx's live regions (and, as Testing Library does by default, scripts and styles). */
export const notInLiveRegion: SelectorMatcherOptions = { ignore: `script, style, ${LIVE}, :is(${LIVE}) *` }

/** The visible element with this text, never its copy in a live region. */
export function findVisibleText(text: string | RegExp) {
  return screen.findByText(text, notInLiveRegion)
}

export function queryVisibleText(text: string | RegExp) {
  return screen.queryByText(text, notInLiveRegion)
}

/** Waits until a live region of the given politeness has announced the text. */
export async function expectAnnounced(text: string | RegExp, politeness: 'polite' | 'assertive') {
  await waitFor(() => {
    const regions = Array.from(document.querySelectorAll(LIVE)).filter(
      el =>
        el.getAttribute('data-astryx-live-region') === politeness ||
        el.getAttribute('data-astryx-modal-live-region') === politeness ||
        el.getAttribute('aria-live') === politeness,
    )
    const said = regions.map(el => el.textContent ?? '').join('\n')
    if (typeof text === 'string') expect(said).toContain(text)
    else expect(said).toMatch(text)
  })
}
