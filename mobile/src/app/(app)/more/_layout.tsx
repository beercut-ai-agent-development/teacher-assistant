import { Stack } from 'expo-router'

import { stackHeader } from '@/navigation/stack-header'
import { useTheme } from '@/theme'

export default function MoreLayout() {
  const theme = useTheme()
  return (
    <Stack screenOptions={{ header: stackHeader, contentStyle: { backgroundColor: theme.colors.paper } }}>
      <Stack.Screen name="index" options={{ title: 'Ещё' }} />
      <Stack.Screen name="publications" options={{ title: 'Публикации' }} />
      <Stack.Screen name="submissions" options={{ title: 'Работы' }} />
      <Stack.Screen name="files" options={{ title: 'Файлы' }} />
      <Stack.Screen name="materials" options={{ title: 'Материалы' }} />
      <Stack.Screen name="audit" options={{ title: 'Журнал действий' }} />
      <Stack.Screen name="stand" options={{ title: 'Стенд' }} />
    </Stack>
  )
}
