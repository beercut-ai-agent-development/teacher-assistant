// The header of every signed-in screen: one row with «Назад» (on pushed screens), the title in
// Golos Text and an optional action on the right, then the quiet status line under it. Passed to
// stacks as `header: props => <ScreenHeader … />`, which feed `right` from `headerRight`; «Чат» and
// «Расписание» draw it themselves (the native tabs have no header).
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useTheme } from '@/theme'
import { AppText } from './AppText'
import { StatusLine } from './StatusLine'

export interface ScreenHeaderProps {
  title: string
  /** Shows «Назад» and calls this; omit on the root screen of a tab. */
  onBack?: () => void
  /** An action at the end of the title row: a ghost button, a counter. */
  right?: ReactNode
  /** The model part of the status line; off where a screen needs the room. On by default. */
  withModel?: boolean
}

export function ScreenHeader({ title, onBack, right, withModel = true }: ScreenHeaderProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  // At large text sizes the title needs the whole row (a word must never break in the middle):
  // the action moves under it, beside the status line.
  const { fontScale } = useWindowDimensions()
  const isRightBelow = Boolean(right) && fontScale > 1.35
  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + theme.space.xs,
          paddingBottom: theme.space.sm,
          paddingLeft: insets.left + (onBack ? theme.space.xs : theme.space.lg),
          paddingRight: insets.right + theme.space.lg,
          backgroundColor: theme.colors.canvas,
          borderBottomColor: theme.colors.hairline,
        },
      ]}>
      <View testID="screen-header-row" style={[styles.row, { minHeight: theme.touchTarget, gap: theme.space.xs }]}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Назад"
            style={({ pressed }) => [
              styles.back,
              { width: theme.touchTarget, height: theme.touchTarget, opacity: pressed ? 0.6 : 1 },
            ]}>
            <Ionicons
              name="chevron-back"
              size={26}
              color={theme.colors.blue}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </Pressable>
        ) : null}
        <AppText variant="title" accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
        {right && !isRightBelow ? <View style={styles.right}>{right}</View> : null}
      </View>
      <View style={{ paddingLeft: onBack ? theme.space.xs + theme.touchTarget : 0 }}>
        <StatusLine withModel={withModel} />
        {isRightBelow ? <View style={styles.rightBelow}>{right}</View> : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center' },
  back: { alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  right: { flexShrink: 0, alignItems: 'flex-end' },
  rightBelow: { alignItems: 'flex-start', marginLeft: -8 },
})
