import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export interface RowProps {
  title: string
  /** One quiet line under the title. */
  subtitle?: string
  /** Something on the left: an icon, a time. */
  leading?: ReactNode
  /** Something on the right; a chevron is drawn when the row opens something and nothing is given. */
  trailing?: ReactNode
  /** Makes the row a button. Without it the row is plain text. */
  onPress?: () => void
  /** Defaults to the title and the subtitle. */
  accessibilityLabel?: string
  accessibilityHint?: string
  /** Draws the title in the red pen (for «Выйти» and other ends). */
  isDestructive?: boolean
  testID?: string
}

/** A list row: hairline under it, at least 44 pt tall, the whole row is the touch target. */
export function Row({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  isDestructive,
  testID,
}: RowProps) {
  const theme = useTheme()
  const body = (
    <>
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      <View style={styles.texts}>
        <AppText variant="bodyStrong" tone={isDestructive ? 'redPen' : 'ink'}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" tone="graphite">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {trailing ??
        (onPress && !isDestructive ? (
          <Ionicons name="chevron-forward" size={18} color={theme.colors.graphite} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        ) : null)}
    </>
  )
  const frame = {
    minHeight: theme.touchTarget + theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderBottomColor: theme.colors.hairline,
    gap: theme.space.md,
  }
  const label = accessibilityLabel ?? [title, subtitle].filter(Boolean).join(', ')
  if (!onPress) {
    return (
      <View testID={testID} style={[styles.row, frame]} accessible accessibilityLabel={label}>
        {body}
      </View>
    )
  }
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => [styles.row, frame, pressed && { backgroundColor: theme.colors.surface }]}>
      {body}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  leading: { alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, gap: 2 },
})
