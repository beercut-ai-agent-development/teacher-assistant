import type { ComponentProps } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
/** `sm`: 32 pt drawn inside a 44 pt touch area (inline actions, quick replies); `lg`: 44 pt (CTAs). */
export type ButtonSize = 'sm' | 'lg'

export interface ButtonProps {
  /** What happens, as a verb: «Войти», «Повторить». Also the accessibility label. */
  label: string
  onPress: () => void
  variant?: ButtonVariant
  size?: ButtonSize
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

/**
 * A button that names its action, drawn as on the web: radius 6, no edge; primary in the action
 * colour, secondary on the neutral fill, ghost in ink, danger on the muted red. A press lays a
 * shade over it and shrinks it a little. The touch area is at least 44 pt at either size. A
 * working state instead of double sends.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'lg',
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
  // A disabled primary is drawn quiet (tint, edge, muted text) at full opacity; the others fade.
  const isQuietPrimary = variant === 'primary' && disabled && !isLoading

  const fill = isQuietPrimary
    ? colors.surface
    : variant === 'primary'
      ? colors.blue
      : variant === 'danger'
        ? colors.errorMuted
        : variant === 'secondary'
          ? colors.neutral
          : 'transparent'
  const textColor = isQuietPrimary
    ? colors.graphite
    : variant === 'primary'
      ? colors.onBlue
      : variant === 'danger'
        ? colors.onErrorMuted
        : colors.ink
  const isSmall = size === 'sm'
  const visualHeight = isSmall ? 32 : theme.touchTarget
  // The small button keeps a 44 pt touch area around its 32 pt face.
  const slop = isSmall ? (theme.touchTarget - visualHeight) / 2 : 0

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: isLoading }}
      disabled={inactive}
      onPress={onPress}
      hitSlop={slop ? { top: slop, bottom: slop } : undefined}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: visualHeight,
          paddingVertical: isSmall ? theme.space.xs : 10,
          borderRadius: theme.radius.button,
          paddingHorizontal: variant === 'ghost' ? theme.space.sm : theme.space.md,
          backgroundColor: fill,
          borderWidth: isQuietPrimary ? 1 : 0,
          borderColor: colors.hairline,
          opacity: disabled && !isLoading && !isQuietPrimary ? 0.5 : 1,
          transform: pressed ? [{ scale: 0.97 }] : undefined,
        },
        isFullWidth && styles.fullWidth,
        style,
      ]}>
      {({ pressed }) => (
        <>
          {pressed ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: theme.radius.button, backgroundColor: colors.overlayPressed }]} />
          ) : null}
          <View style={styles.content}>
            {isLoading ? (
              <ActivityIndicator size="small" color={textColor} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            ) : icon ? (
              <Ionicons name={icon} size={16} color={textColor} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            ) : null}
            <AppText variant="label" style={[styles.label, { color: textColor }]}>
              {label}
            </AppText>
          </View>
        </>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    justifyContent: 'center',
    alignSelf: 'flex-start',
    // Never wider than the column it stands in, whatever the text size.
    maxWidth: '100%',
  },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  label: { textAlign: 'center', flexShrink: 1 },
})
