// The header of every signed-in screen: the title in Literata, a back button on pushed screens,
// and the quiet status line under it. Passed to navigators as `header: props => <ScreenHeader … />`.
import { Pressable, StyleSheet, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useTheme } from '@/theme'
import { AppText } from './AppText'
import { StatusLine } from './StatusLine'

export interface ScreenHeaderProps {
  title: string
  /** Shows «Назад» and calls this; omit on the root screen of a tab. */
  onBack?: () => void
}

export function ScreenHeader({ title, onBack }: ScreenHeaderProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + theme.space.sm,
          paddingBottom: theme.space.md,
          paddingHorizontal: theme.space.lg,
          backgroundColor: theme.colors.paper,
          borderBottomColor: theme.colors.hairline,
          gap: theme.space.xs,
        },
      ]}>
      {onBack ? (
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Назад"
          hitSlop={8}
          style={[styles.back, { minHeight: theme.touchTarget, marginLeft: -theme.space.xs }]}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.blue} accessibilityElementsHidden />
          <AppText variant="label" tone="blue">
            Назад
          </AppText>
        </Pressable>
      ) : null}
      <AppText variant="title" accessibilityRole="header">
        {title}
      </AppText>
      <StatusLine />
    </View>
  )
}

const styles = StyleSheet.create({
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2 },
})
