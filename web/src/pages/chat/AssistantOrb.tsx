// The assistant's one identity: an orb, a sphere of slowly flowing light with a luminous rim. Large on the landing (the hero), mid-sized where a reply
// is being written (thinking: it acts as if hovered), and, once the reply is in, a small still
// disc beside every reply — the same orb at rest. The live orb is the React Bits Orb (WebGL2);
// where it cannot or should not run — reduced motion, no WebGL, a lost context, or another orb
// already drawing on the page — the static CSS disc stands in. The orb is decoration: it is
// hidden from assistive technology, and it never waits on anything nor holds up the reply.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useThemeMode } from '../../app/theme-mode'
import { palette } from '../../motion/palette'
import { usePrefersReducedMotion } from '../../motion/useMediaPreference'
import { canUseWebGL, useWebGLSlot } from '../../motion/webgl'
import Orb from '../../reactbits/Orb/Orb'

export type OrbRole = 'hero' | 'thinking' | 'settling'

/** How long a fresh reply's mark stays alive after the reply arrived, before it comes to rest. */
export const SETTLE_MS = 400

// Thinking is plainly more alive than idle: the ribbons flow about four times as fast, the rim
// burns brighter and the sphere breathes. Settling flows slowly down to rest.
const TUNING: Record<OrbRole, { speed: number; glow: number; hoverIntensity: number; flow: number; breath: number }> = {
  hero: { speed: 0.55, glow: 1.2, hoverIntensity: 0.8, flow: 0.9, breath: 0 },
  thinking: { speed: 1.5, glow: 1.9, hoverIntensity: 1.2, flow: 1.4, breath: 0.035 },
  settling: { speed: 0.6, glow: 1.1, hoverIntensity: 0.5, flow: 0.45, breath: 0 },
}

export function AssistantOrb({ role, className }: { role: OrbRole; className?: string }) {
  const id = useMemo(() => Symbol(role), [role])
  const isReduced = usePrefersReducedMotion()
  const [isLost, setIsLost] = useState(false)
  const wantsLive = !isReduced && !isLost && canUseWebGL()
  const isLive = useWebGLSlot(id, wantsLive)
  const { appearance } = useThemeMode()
  const colors = palette[appearance]
  const frame = useRef<HTMLSpanElement>(null)

  const giveUp = useCallback(() => setIsLost(true), [])

  // A lost context (the GPU reset, too many contexts) leaves the disc; nothing tries to restore it.
  useEffect(() => {
    const element = frame.current
    if (!element || !isLive) return
    const onLost = (event: Event) => {
      event.preventDefault()
      giveUp()
    }
    element.addEventListener('webglcontextlost', onLost, true)
    return () => element.removeEventListener('webglcontextlost', onLost, true)
  }, [isLive, giveUp])

  const tuning = TUNING[role]
  return (
    <span
      ref={frame}
      className={`reload-orb${className ? ` ${className}` : ''}`}
      data-role={role}
      data-thinking={role === 'thinking' ? '' : undefined}
      data-live={isLive ? '' : undefined}
      aria-hidden="true">
      {isLive && (
        <Orb
          colors={[colors.orbTeal, colors.orbBlue, colors.orbCore]}
          // A transparent ground keeps the ring see-through on the light and dark surfaces alike.
          backgroundColor="transparent"
          speed={tuning.speed}
          glow={tuning.glow}
          hoverIntensity={tuning.hoverIntensity}
          forceHoverState={role === 'thinking'}
          followCursor={role === 'hero'}
          rotateOnHover
          // A sphere, not a blob: the rim wobbles a little, the glass stays round.
          wobble={0.45}
          clickPulse={false}
          intro={role === 'hero'}
          // WebGL that fails after the probe said yes (no context, a program that does not link)
          // puts the disc back rather than leave a blank hole where the orb should be.
          onFail={giveUp}
          body={{
            colors: [colors.orbCore, colors.orbTeal, colors.orbBlue, colors.orbViolet],
            flow: tuning.flow,
            breath: tuning.breath,
            isDaylight: appearance === 'light',
          }}
        />
      )}
    </span>
  )
}

/** Replies whose mark has come to rest; a reply shown again starts still. */
const settled = new Set<string>()

/**
 * The small mark beside a reply. For a reply that has just arrived (`settleKey`), the orb that was
 * thinking lives on in the mark for a moment and then comes to rest as the disc.
 */
export function AssistantMark({ settleKey = null }: { settleKey?: string | null }) {
  // Whether the mark is alive follows the key alone: a key that goes away (the reply is no longer
  // the fresh one) brings it to rest at once and hands back the page's one canvas.
  const [, rest] = useReducer((count: number) => count + 1, 0)
  const isSettling = settleKey !== null && !settled.has(settleKey)
  useEffect(() => {
    if (settleKey === null || settled.has(settleKey)) return
    const timer = window.setTimeout(() => {
      settled.add(settleKey)
      rest()
    }, SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [settleKey])
  return isSettling ? <AssistantOrb role="settling" className="reload-mark" /> : <span className="reload-orb reload-mark" aria-hidden="true" />
}
