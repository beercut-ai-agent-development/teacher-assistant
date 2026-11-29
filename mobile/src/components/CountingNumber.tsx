// A number the server returned, counted to the new value when it changes (the counters of the
// motion table: records in the journal, model requests left). The first value and every value
// under Reduce Motion are shown as they are. Screen readers hear only the final value.
import { useEffect, useState } from 'react'
import Animated, { Easing, useAnimatedReaction, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { formatNumber } from '@/lib/format'
import { AppText } from '@/ui'

export interface CountingNumberProps {
  value: number
  /** Accessible name of the counter: «Записей в журнале». */
  label: string
  testID?: string
}

export function CountingNumber({ value, label, testID }: CountingNumberProps) {
  const isReduced = useReducedMotion()
  const [shown, setShown] = useState(value)
  const progress = useSharedValue(value)

  useAnimatedReaction(
    () => Math.round(progress.value),
    (current, before) => {
      if (current !== before) scheduleOnRN(setShown, current)
    },
  )

  useEffect(() => {
    if (isReduced) {
      progress.set(value)
      return
    }
    progress.set(
      withTiming(value, { duration: 700, easing: Easing.out(Easing.cubic) }, finished => {
        if (finished) scheduleOnRN(setShown, value)
      }),
    )
  }, [value, isReduced, progress])

  // Under Reduce Motion the number simply changes.
  const text = isReduced ? value : shown

  return (
    <Animated.View accessible accessibilityRole="text" accessibilityLabel={`${label}: ${formatNumber(value)}`} testID={testID}>
      <AppText variant="display" tabular maxFontSizeMultiplier={1.4}>
        {formatNumber(text)}
      </AppText>
    </Animated.View>
  )
}
