import { Stack } from 'expo-router'

import { stackHeader } from '@/navigation/stack-header'
import { useTheme } from '@/theme'

export const unstable_settings = { initialRouteName: 'index' }

export default function SubmissionsLayout() {
  const theme = useTheme()
  return (
    <Stack screenOptions={{ header: stackHeader, contentStyle: { backgroundColor: theme.colors.paper } }}>
      <Stack.Screen name="index" options={{ title: 'Работы студентов' }} />
      <Stack.Screen name="[id]" options={{ title: 'Работа' }} />
      <Stack.Screen name="paste" options={{ title: 'Вставить текст' }} />
    </Stack>
  )
}
