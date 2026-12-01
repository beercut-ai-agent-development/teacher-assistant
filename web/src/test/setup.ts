import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { sessionValue } from '../api/storage'

// Every render is under React.StrictMode, as the app is (main.tsx): renders and effects run
// twice, so a component that only works with a single render fails here as in the browser.
// The screens are lazy chunks: under a full parallel run the first import of a heavy screen
// (the chat) can take longer than the default second, so `findBy…` waits up to five.
configure({ reactStrictMode: true, asyncUtilTimeout: 5000 })

// jsdom lacks these browser APIs that Astryx and the motion code read.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}
// jsdom has <dialog> without its modal methods; Astryx dialogs call them.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.show = function show(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}

// jsdom does not scroll; screens call this when a link points to a section.
Element.prototype.scrollIntoView ??= function scrollIntoView() {}
Element.prototype.scrollTo ??= function scrollTo() {}

// jsdom has no object URLs; tests spy on these (restored after each test).
URL.createObjectURL ??= () => 'blob:test'
URL.revokeObjectURL ??= () => {}

globalThis.ResizeObserver ??= NoopObserver as unknown as typeof ResizeObserver
globalThis.IntersectionObserver ??= NoopObserver as unknown as typeof IntersectionObserver

afterEach(() => {
  cleanup()
  // Astryx's live regions stay mounted on the body between tests; an announcement must not leak
  // into the next test (it would satisfy or confuse its assertions).
  document.querySelectorAll('[data-astryx-live-region], [data-astryx-modal-live-region]').forEach(region => {
    region.textContent = ''
  })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  sessionStorage.clear()
  sessionValue.clearMemory()
  localStorage.clear()
})

// jsdom has no WebGL or 2D canvas; the background component checks for a null context.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
