import Ionicons from '@expo/vector-icons/Ionicons'
import type { ComponentProps } from 'react'
import { Pressable, View } from 'react-native'

import { useTheme, type Palette } from '@/theme'
import { AppText } from '@/ui'

interface Props {
  title: string
  subtitle?: string
  icon: ComponentProps<typeof Ionicons>['name']
  accent?: 'blue' | 'stamp' | 'graphite'
  background?: keyof Palette
  onPress: () => void
}

export function WorkspaceTile({ title, subtitle, icon, accent = 'blue', background = 'surface', onPress }: Props) {
  const theme = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={subtitle} onPress={onPress}
      style={({ pressed }) => ({
        flex: 1, minWidth: 0, padding: theme.space.lg, gap: theme.space.md, borderRadius: theme.space.xl,
        backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors[background],
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ padding: theme.space.sm, borderRadius: theme.radius.card, backgroundColor: theme.colors.paper }}>
          <Ionicons name={icon} size={22} color={theme.colors[accent]} accessible={false} />
        </View>
        <Ionicons name="arrow-up-outline" size={16} color={theme.colors.graphite} accessible={false}
          style={{ transform: [{ rotate: '45deg' }] }} />
      </View>
      <View style={{ gap: theme.space.xs }}>
        <AppText variant="bodyStrong">{title}</AppText>
        {subtitle ? <AppText variant="caption" tone="graphite">{subtitle}</AppText> : null}
      </View>
    </Pressable>
  )
}
