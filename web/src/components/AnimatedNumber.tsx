// A number the server returned, counted up from the previous value when it changes (React Bits
// `CountUp`). The first value and every value under reduced motion are shown as they are.
import { useState } from 'react'
import { HStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import CountUp from '../reactbits/CountUp/CountUp'
import { formatNumber } from '../app/format'
import { usePrefersReducedMotion } from '../motion/useMediaPreference'

export interface AnimatedNumberProps {
  value: number
  /** Accessible name of the counter, e.g. «Записей в журнале». */
  label: string
  size?: 'base' | 'xl' | '2xl' | '3xl'
}

export function AnimatedNumber({ value, label, size = '2xl' }: AnimatedNumberProps) {
  const isReduced = usePrefersReducedMotion()
  // The value before the last change: the count runs from it to the new one.
  const [shown, setShown] = useState({ from: value, to: value })
  if (shown.to !== value) setShown({ from: shown.to, to: value })
  const from = shown.to === value ? shown.from : value

  return (
    <HStack role="status" aria-label={label} aria-live="polite">
      <Text size={size} weight="semibold" hasTabularNumbers>
        {isReduced || from === value ? (
          formatNumber(value)
        ) : (
          <CountUp key={value} from={from} to={value} duration={0.8} separator={' '} trigger="load" />
        )}
      </Text>
    </HStack>
  )
}
