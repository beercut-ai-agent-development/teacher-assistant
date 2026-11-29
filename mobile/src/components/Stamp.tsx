// The green stamp «Опубликовано»: a rubber stamp in the stamp colour, slightly turned, as on a
// signed handout. When `isFresh` (the teacher has just confirmed) it presses in once with a spring;
// with Reduce Motion it only fades in. Otherwise it simply stands there.
import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

import { useTheme } from '@/theme'
import { AppText } from '@/ui'

export interface StampProps {
  /** «Опубликовано» by default. */
  label?: string
  /** A quiet line under the label: the time or the record. */
  detail?: string
  /** Presses in once on mount; for the moment of confirmation only. */
  isFresh?: boolean
  testID?: string
}

export function Stamp({ label = 'Опубликовано', detail, isFresh = false, testID }: StampProps) {
  const theme = useTheme()
  const isReduced = useReducedMotion()
  const scale = useSharedValue(isFresh && !isReduced ? 1.7 : 1)
  const opacity = useSharedValue(isFresh ? 0 : 1)

  useEffect(() => {
    if (!isFresh) return
    opacity.value = withTiming(1, { duration: isReduced ? 220 : 120 })
    if (!isReduced) scale.value = withSpring(1, { damping: 11, stiffness: 260, mass: 0.7 })
  }, [isFresh, isReduced, opacity, scale])

  const pressed = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }, { rotate: '-4deg' }] }))

  return (
    <Animated.View
      testID={testID}
      accessible
      accessibilityRole="text"
      accessibilityLabel={detail ? `${label}. ${detail}` : label}
      style={[styles.frame, pressed]}>
      <View
        style={[
          styles.outer,
          { borderColor: theme.colors.stamp, borderRadius: theme.radius.control, padding: theme.space.xxs },
        ]}>
        <View
          style={[
            styles.inner,
            {
              borderColor: theme.colors.stamp,
              borderRadius: theme.radius.control - 2,
              paddingHorizontal: theme.space.md,
              paddingVertical: theme.space.xs,
            },
          ]}>
          <AppText variant="heading" tone="stamp" style={{ fontFamily: theme.fonts.serifSemiBold }} maxFontSizeMultiplier={1.6}>
            {label}
          </AppText>
          {detail ? (
            <AppText variant="caption" tone="stamp" tabular maxFontSizeMultiplier={1.6}>
              {detail}
            </AppText>
          ) : null}
        </View>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  frame: { alignSelf: 'flex-start' },
  outer: { borderWidth: 2 },
  inner: { borderWidth: 1, alignItems: 'center' },
})
