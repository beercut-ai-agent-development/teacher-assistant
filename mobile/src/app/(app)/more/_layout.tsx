import { Stack } from 'expo-router'

import { stackHeader, stackHeaderWith } from '@/navigation/stack-header'
import { useTheme } from '@/theme'

export const unstable_settings = { initialRouteName: 'index' }

export default function MoreLayout() {
  const theme = useTheme()
  return (
    <Stack screenOptions={{ header: stackHeader, contentStyle: { backgroundColor: theme.colors.paper } }}>
      <Stack.Screen name="index" options={{ title: 'Ещё' }} />
      <Stack.Screen name="publications/index" options={{ title: 'Публикации' }} />
      <Stack.Screen name="publications/[id]" options={{ title: 'Публикация' }} />
      <Stack.Screen name="submissions/index" options={{ title: 'Работы' }} />
      <Stack.Screen name="submissions/[id]" options={{ title: 'Работа' }} />
      <Stack.Screen name="submissions/paste" options={{ title: 'Вставить текст' }} />
      <Stack.Screen name="files" options={{ title: 'Файлы' }} />
      <Stack.Screen name="materials/index" options={{ title: 'Материалы' }} />
      <Stack.Screen name="materials/[courseId]/[slug]" options={{ title: 'Документ' }} />
      <Stack.Screen name="audit" options={{ title: 'Журнал действий', header: stackHeaderWith({ withModel: false }) }} />
      <Stack.Screen name="stand" options={{ title: 'Стенд' }} />
    </Stack>
  )
}
