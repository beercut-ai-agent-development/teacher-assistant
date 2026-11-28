import { Pressable, StyleSheet, View } from 'react-native'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export interface SegmentOption<T extends string> {
  value: T
  label: string
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  /** Names the whole control for screen readers: «Период». */
  accessibilityLabel: string
}

/** A row of mutually exclusive segments; wraps to a second row at large text sizes. */
export function SegmentedControl<T extends string>({ options, value, onChange, accessibilityLabel }: SegmentedControlProps<T>) {
  const theme = useTheme()
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, { backgroundColor: theme.colors.surface, borderRadius: theme.radius.control + 2, padding: 3 }]}>
      {options.map(option => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[
              styles.segment,
              {
                minHeight: theme.touchTarget - 6,
                borderRadius: theme.radius.control,
                paddingHorizontal: theme.space.md,
                backgroundColor: selected ? theme.colors.paper : 'transparent',
                borderColor: selected ? theme.colors.hairline : 'transparent',
              },
            ]}>
            <AppText variant="label" tone={selected ? 'ink' : 'graphite'} style={styles.label}>
              {option.label}
            </AppText>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', flexWrap: 'wrap' },
  segment: { flexGrow: 1, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth * 2 },
  label: { textAlign: 'center' },
})
