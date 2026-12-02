import type { ComponentProps } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

export interface ButtonProps {
  /** What happens, as a verb: «Войти», «Повторить». Also the accessibility label. */
  label: string
  onPress: () => void
  variant?: ButtonVariant
  /** Shows a spinner, keeps the label for screen readers and ignores taps. */
  isLoading?: boolean
  disabled?: boolean
  /** An Ionicons glyph before the label. */
  icon?: ComponentProps<typeof Ionicons>['name']
  /** Stretch to the width of the parent. */
  isFullWidth?: boolean
  accessibilityHint?: string
  style?: StyleProp<ViewStyle>
  testID?: string
}

/** A button of at least 44 pt that names its action; a working state instead of double sends. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  isLoading = false,
  disabled = false,
  icon,
  isFullWidth = false,
  accessibilityHint,
  style,
  testID,
}: ButtonProps) {
  const theme = useTheme()
  const { colors } = theme
  const inactive = disabled || isLoading

  const fill =
    variant === 'primary' ? colors.blue : variant === 'danger' ? colors.redPen : variant === 'secondary' ? colors.paper : 'transparent'
  const textColor = variant === 'primary' || variant === 'danger' ? colors.onBlue : colors.blue
  const border = variant === 'secondary' ? colors.border : 'transparent'

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: isLoading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: theme.touchTarget,
          borderRadius: theme.radius.control,
          paddingHorizontal: variant === 'ghost' ? theme.space.sm : theme.space.lg,
          backgroundColor: fill,
          borderColor: border,
          opacity: disabled && !isLoading ? 0.45 : pressed ? 0.82 : 1,
        },
        isFullWidth && styles.fullWidth,
        style,
      ]}>
      <View style={styles.content}>
        {isLoading ? (
          <ActivityIndicator size="small" color={textColor} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        ) : icon ? (
          <Ionicons name={icon} size={18} color={textColor} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        ) : null}
        <AppText variant="label" style={[styles.label, { color: textColor }]}>
          {label}
        </AppText>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    borderWidth: StyleSheet.hairlineWidth * 2,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    // Never wider than the column it stands in, whatever the text size.
    maxWidth: '100%',
    paddingVertical: 10,
  },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  label: { textAlign: 'center', flexShrink: 1 },
})
