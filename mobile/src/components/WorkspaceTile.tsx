// An action card, as on the web: paper with a 1 pt edge, radius 16 and a light shadow; the icon on
// a 32 pt marker tile, the title in semibold, an optional muted line under it. A press tints it.
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ComponentProps } from 'react'
import { Pressable, View } from 'react-native'

import { useTheme } from '@/theme'
import { AppText } from '@/ui'

interface Props {
  title: string
  subtitle?: string
  icon: ComponentProps<typeof Ionicons>['name']
  onPress: () => void
}

export function WorkspaceTile({ title, subtitle, icon, onPress }: Props) {
  const theme = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={subtitle} onPress={onPress}
      style={({ pressed }) => ({
        flex: 1, minWidth: 0, padding: theme.space.md, gap: theme.space.sm, borderRadius: theme.radius.panel,
        borderWidth: 1, borderColor: theme.colors.hairline, boxShadow: theme.shadow.card,
        backgroundColor: pressed ? theme.colors.controlHover : theme.colors.paper,
        transform: pressed ? [{ scale: 0.97 }] : undefined,
      })}>
      <View style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.tile, backgroundColor: theme.colors.marker }}>
        <Ionicons name={icon} size={16} color={theme.colors.onMarker} accessible={false} />
      </View>
      <View style={{ gap: theme.space.xxs }}>
        <AppText variant="bodyStrong" style={{ fontFamily: theme.fonts.uiSemiBold }}>{title}</AppText>
        {subtitle ? <AppText variant="caption" tone="graphite">{subtitle}</AppText> : null}
      </View>
    </Pressable>
  )
}
