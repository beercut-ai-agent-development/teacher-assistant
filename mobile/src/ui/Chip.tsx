import { Pressable, StyleSheet } from 'react-native'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export interface ChipProps {
  label: string
  isSelected: boolean
  onPress: () => void
  /** Defaults to the label. */
  accessibilityLabel?: string
}

/** A filter chip: 36 pt drawn, 44 pt to the finger. */
export function Chip({ label, isSelected, onPress, accessibilityLabel }: ChipProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: isSelected }}
      style={({ pressed }) => [
        styles.chip,
        {
          minHeight: 36,
          paddingHorizontal: theme.space.md,
          borderRadius: theme.radius.pill,
          borderColor: isSelected ? theme.colors.blue : theme.colors.border,
          backgroundColor: isSelected ? theme.colors.blue : pressed ? theme.colors.surface : theme.colors.paper,
        },
      ]}>
      <AppText variant="label" tone={isSelected ? 'onBlue' : 'ink'}>
        {label}
      </AppText>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  chip: { borderWidth: StyleSheet.hairlineWidth * 2, justifyContent: 'center', alignItems: 'center' },
})
