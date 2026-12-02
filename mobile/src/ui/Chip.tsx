import { Pressable, StyleSheet, View } from 'react-native'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export interface ChipProps {
  label: string
  isSelected: boolean
  onPress: () => void
  /** Defaults to the label. */
  accessibilityLabel?: string
}

/**
 * A filter chip: a 36 pt pill drawn inside a 44 pt touch area. The area is the pressable itself
 * (not a hit slop), so a horizontal scroll row cannot clip it.
 */
export function Chip({ label, isSelected, onPress, accessibilityLabel }: ChipProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: isSelected }}
      style={[styles.area, { minHeight: theme.touchTarget }]}>
      {({ pressed }) => (
        <View
          style={[
            styles.chip,
            {
              minHeight: theme.touchTarget - 8,
              paddingHorizontal: theme.space.md,
              borderRadius: theme.radius.pill,
              borderColor: isSelected ? theme.colors.blue : theme.colors.controlBorder,
              backgroundColor: isSelected ? theme.colors.blue : pressed ? theme.colors.surface : theme.colors.paper,
            },
          ]}>
          <AppText variant="label" tone={isSelected ? 'onBlue' : 'ink'}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  area: { justifyContent: 'center' },
  chip: { borderWidth: StyleSheet.hairlineWidth * 2, justifyContent: 'center', alignItems: 'center' },
})
