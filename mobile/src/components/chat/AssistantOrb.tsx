// The assistant's one identity, as on the web: an orb — a deep sphere with teal and mint light in it
// and a gloss on top — drawn with React Native's own radial gradients (no native module). Beside
// every reply it is a small still disc; where a reply is being written it is alive: the light turns
// slowly and the sphere breathes. With Reduce Motion it stands still. It is decoration, hidden from
// assistive technology, and it never holds anything up. «Составляю ответ…» beside it carries a
// band of light that sweeps across the words while the request runs.
import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'

import { useTheme } from '@/theme'
import { AppText } from '@/ui'

const TURN_MS = 7000
const BREATH_MS = 1400
const SWEEP_MS = 1800

export function AssistantOrb({ size, isThinking = false }: { size: number; isThinking?: boolean }) {
  const { colors } = useTheme()
  const isReduced = useReducedMotion()
  const isAlive = isThinking && !isReduced
  const turn = useSharedValue(0)
  const breath = useSharedValue(1)

  useEffect(() => {
    if (!isAlive) return
    turn.value = withRepeat(withTiming(360, { duration: TURN_MS, easing: Easing.linear }), -1)
    breath.value = withRepeat(
      withSequence(withTiming(1.035, { duration: BREATH_MS, easing: Easing.inOut(Easing.sin) }), withTiming(1, { duration: BREATH_MS, easing: Easing.inOut(Easing.sin) })),
      -1,
    )
    return () => {
      cancelAnimation(turn)
      cancelAnimation(breath)
      turn.value = 0
      breath.value = 1
    }
  }, [isAlive, turn, breath])

  const sphere = useAnimatedStyle(() => ({ transform: [{ scale: breath.value }] }))
  const light = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }))

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={isThinking ? 'orb-thinking' : 'orb'}
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          backgroundImage: `radial-gradient(circle at 42% 36%, ${colors.orbBlue}, ${colors.orbCore} 68%, ${colors.orbViolet} 100%)`,
          boxShadow: `0px ${Math.round(size * 0.12)}px ${Math.round(size * 0.4)}px ${colors.orbShadow}`,
        },
        sphere,
      ]}>
      <Animated.View
        style={[
          {
            position: 'absolute',
            top: 0,
            left: 0,
            width: size,
            height: size,
            backgroundImage: `radial-gradient(ellipse 78% 26% at 52% 52%, ${colors.orbTeal}, transparent 72%), radial-gradient(ellipse 62% 20% at 40% 68%, ${colors.orbMint}, transparent 70%)`,
          },
          light,
        ]}
      />
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: size,
          height: size,
          backgroundImage: `radial-gradient(circle at 33% 27%, ${colors.orbGloss}, transparent 17%)`,
        }}
      />
    </Animated.View>
  )
}

export const THINKING = 'Составляю ответ…'

/** The words of the thinking state with a band of light sweeping across them; still with Reduce Motion. */
function ShimmerText({ text }: { text: string }) {
  const theme = useTheme()
  const isReduced = useReducedMotion()
  const [width, setWidth] = useState(0)
  const sweep = useSharedValue(0)

  useEffect(() => {
    if (isReduced || !width) return
    sweep.value = 0
    sweep.value = withRepeat(withTiming(1, { duration: SWEEP_MS, easing: Easing.inOut(Easing.quad) }), -1)
    return () => cancelAnimation(sweep)
  }, [isReduced, width, sweep])

  const band = Math.max(48, width * 0.35)
  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: -band + sweep.value * (width + band) }] }))

  return (
    <View testID="thinking-words" onLayout={event => setWidth(event.nativeEvent.layout.width)} style={{ overflow: 'hidden', flexShrink: 1 }}>
      <AppText variant="label" tone="graphite">
        {text}
      </AppText>
      {isReduced || !width ? null : (
        <Animated.View
          pointerEvents="none"
          testID="shimmer"
          style={[
            {
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: band,
              backgroundImage: `linear-gradient(90deg, transparent, ${theme.colors.shimmer}, transparent)`,
            },
            moving,
          ]}
        />
      )}
    </View>
  )
}

/** The assistant at work: the orb where the reply will appear, and what it is doing, said once. */
export function Composing() {
  const theme = useTheme()
  const isAnnounced = useRef(false)
  useEffect(() => {
    if (isAnnounced.current) return
    isAnnounced.current = true
    // Not `announce` from '@/ui': the line has no live region, so on Android too this is its one channel.
    AccessibilityInfo.announceForAccessibility(THINKING)
  }, [])
  return (
    <View testID="composing" style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.md, paddingVertical: theme.space.xs }}>
      <AssistantOrb size={32} isThinking />
      <ShimmerText text={THINKING} />
    </View>
  )
}
