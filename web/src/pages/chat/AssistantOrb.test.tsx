// The assistant's orb in each of its states, and the rules around its WebGL: in flight it is alive
// and acts as if hovered; settled, a reply carries a still disc; with reduced motion or without
// WebGL there is no canvas at all; and a page never holds two live canvases.
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppProviders } from '../../app/providers'
import { AssistantMark, AssistantOrb, SETTLE_MS } from './AssistantOrb'

const webgl = vi.hoisted(() => ({ supported: true }))
const orbProps = vi.hoisted(() => [] as Record<string, unknown>[])

vi.mock('../../motion/webgl', async importOriginal => {
  const actual = await importOriginal<typeof import('../../motion/webgl')>()
  return { ...actual, canUseWebGL: () => webgl.supported }
})

// The React Bits Orb draws with WebGL2, which jsdom lacks: a canvas stands in, and its props are kept.
vi.mock('../../reactbits/Orb/Orb', () => ({
  default: (props: Record<string, unknown>) => {
    orbProps.push(props)
    return <canvas data-orb="" />
  },
}))

function prefersReducedMotion(isReduced: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    query =>
      ({
        matches: isReduced && query.includes('prefers-reduced-motion: reduce'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )
}

const canvases = () => document.querySelectorAll('canvas').length
const inApp = (node: React.ReactNode) => render(<AppProviders>{node}</AppProviders>)

beforeEach(() => {
  webgl.supported = true
  orbProps.length = 0
  prefersReducedMotion(false)
})

afterEach(() => vi.useRealTimers())

describe('the assistant’s orb', () => {
  it('is alive while a reply is in flight, acting as if hovered', () => {
    inApp(<AssistantOrb role="thinking" />)
    expect(canvases()).toBe(1)
    expect(document.querySelector('.reload-orb')).toHaveAttribute('data-live')
    expect(document.querySelector('.reload-orb')).toHaveAttribute('aria-hidden', 'true')
    expect(orbProps.at(-1)).toMatchObject({ forceHoverState: true })
  })

  it('is the hero on the landing, not forced into its hover state', () => {
    inApp(<AssistantOrb role="hero" />)
    expect(canvases()).toBe(1)
    expect(orbProps.at(-1)).toMatchObject({ forceHoverState: false })
  })

  it('settles beside a fresh reply and comes to rest as a still disc', () => {
    vi.useFakeTimers()
    inApp(<AssistantMark settleKey="turn-settles" />)
    expect(canvases()).toBe(1)
    expect(orbProps.at(-1)).toMatchObject({ forceHoverState: false })
    act(() => vi.advanceTimersByTime(SETTLE_MS))
    expect(canvases()).toBe(0)
    expect(document.querySelector('.reload-mark')).not.toHaveAttribute('data-live')
  })

  it('marks a stored reply with the still disc at once', () => {
    inApp(<AssistantMark />)
    expect(canvases()).toBe(0)
    expect(document.querySelector('.reload-orb.reload-mark')).toBeInTheDocument()
  })

  it('draws no WebGL at all with reduced motion: the static disc stands in', () => {
    prefersReducedMotion(true)
    inApp(<AssistantOrb role="thinking" />)
    expect(canvases()).toBe(0)
    expect(document.querySelector('.reload-orb')).not.toHaveAttribute('data-live')
  })

  it('falls back to the static disc without WebGL', () => {
    webgl.supported = false
    inApp(<AssistantOrb role="hero" />)
    expect(canvases()).toBe(0)
    expect(document.querySelector('.reload-orb')).toBeInTheDocument()
  })

  it('keeps one live canvas on a page; the second orb waits for the first to let go', () => {
    const { rerender } = inApp(
      <>
        <AssistantOrb role="hero" />
        <AssistantOrb role="thinking" />
      </>,
    )
    expect(canvases()).toBe(1)
    rerender(
      <AppProviders>
        <AssistantOrb role="thinking" />
      </AppProviders>,
    )
    expect(canvases()).toBe(1)
    expect(document.querySelector('.reload-orb[data-thinking]')).toHaveAttribute('data-live')
  })

  it('gives up its canvas when the WebGL context is lost', () => {
    inApp(<AssistantOrb role="thinking" />)
    const canvas = document.querySelector('canvas')!
    act(() => {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    })
    expect(canvases()).toBe(0)
  })
})
