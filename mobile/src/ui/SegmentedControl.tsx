import * as Haptics from 'expo-haptics'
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

/**
 * A row of mutually exclusive segments, drawn as the web's tab list: a tinted track (radius 12,
 * padding 4), the chosen segment on the menu-option fill in semibold. Each segment is a 44 pt
 * touch area with a 36 pt face; wraps to a second row at large text sizes. A change ticks the
 * selection haptic.
 */
export function SegmentedControl<T extends string>({ options, value, onChange, accessibilityLabel }: SegmentedControlProps<T>) {
  const theme = useTheme()
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, { backgroundColor: theme.colors.surface, borderRadius: theme.radius.control, paddingHorizontal: theme.space.xs }]}>
      {options.map(option => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) void Haptics.selectionAsync().catch(() => undefined)
              onChange(option.value)
            }}
            style={[styles.segment, { minHeight: theme.touchTarget }]}>
            {({ pressed }) => (
              <View
                style={[
                  styles.face,
                  {
                    minHeight: 36,
                    borderRadius: theme.radius.button + 2,
                    paddingHorizontal: theme.space.md,
                    backgroundColor: selected ? theme.colors.menuOption : pressed ? theme.colors.controlHover : 'transparent',
                  },
                ]}>
                <AppText
                  variant="label"
                  tone="graphite"
                  style={[styles.label, selected ? { color: theme.colors.onMenuOption, fontFamily: theme.fonts.uiSemiBold } : null]}>
                  {option.label}
                </AppText>
              </View>
            )}
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', flexWrap: 'wrap' },
  segment: { flexGrow: 1, flexShrink: 0, justifyContent: 'center' },
  face: { alignItems: 'center', justifyContent: 'center' },
  label: { textAlign: 'center' },
})
