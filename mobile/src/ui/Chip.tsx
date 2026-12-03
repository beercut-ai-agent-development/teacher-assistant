import * as Haptics from 'expo-haptics'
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
 * A filter chip, drawn as the web's tab: a 32 pt face (radius 12) inside a 44 pt touch area. The
 * area is the pressable itself (not a hit slop), so a horizontal scroll row cannot clip it.
 * Unselected: an edge and muted text; selected: the menu-option fill. A change ticks the
 * selection haptic.
 */
export function Chip({ label, isSelected, onPress, accessibilityLabel }: ChipProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={() => {
        if (!isSelected) void Haptics.selectionAsync().catch(() => undefined)
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: isSelected }}
      style={[styles.area, { minHeight: theme.touchTarget }]}>
      {({ pressed }) => (
        <View
          style={[
            styles.chip,
            {
              minHeight: 32,
              paddingHorizontal: theme.space.md,
              borderRadius: theme.radius.control,
              borderWidth: isSelected ? 0 : 1,
              borderColor: theme.colors.hairline,
              backgroundColor: isSelected ? theme.colors.menuOption : pressed ? theme.colors.controlHover : 'transparent',
            },
          ]}>
          <AppText
            variant="label"
            tone="graphite"
            style={isSelected ? { color: theme.colors.onMenuOption, fontFamily: theme.fonts.uiSemiBold } : undefined}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  area: { justifyContent: 'center' },
  chip: { justifyContent: 'center', alignItems: 'center' },
})
