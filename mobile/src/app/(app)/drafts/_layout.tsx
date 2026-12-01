import { Stack } from 'expo-router'

import { stackHeader } from '@/navigation/stack-header'
import { useTheme } from '@/theme'

export const unstable_settings = { initialRouteName: 'index' }

export default function DraftsLayout() {
  const theme = useTheme()
  return (
    <Stack screenOptions={{ header: stackHeader, contentStyle: { backgroundColor: theme.colors.paper } }}>
      <Stack.Screen name="index" options={{ title: 'Черновики' }} />
      <Stack.Screen name="[id]" options={{ title: 'Черновик' }} />
      <Stack.Screen name="preview/[id]" options={{ title: 'Предпросмотр' }} />
    </Stack>
  )
}
