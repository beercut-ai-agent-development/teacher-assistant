// The four tabs of the Design: Чат, Расписание, Черновики, Ещё. «Черновики» and «Ещё» are
// stacks of their own (their screens push), so their headers come from those stacks.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Tabs } from 'expo-router/js-tabs'
import type { ComponentProps } from 'react'
import type { ColorValue } from 'react-native'

import { claimEdits } from '@/lib/unsavedEdits'
import { useSession } from '@/session'
import { useTheme } from '@/theme'
import { ScreenHeader } from '@/ui'

type IconName = ComponentProps<typeof Ionicons>['name']

function tabIcon(name: IconName) {
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={typeof color === 'string' ? color : undefined} size={size} />
  }
  return TabIcon
}

export default function AppTabsLayout() {
  const theme = useTheme()
  const { teacher } = useSession()
  // Unsaved text survives a 401 for the same teacher; another teacher starts clean.
  if (teacher) claimEdits(teacher.id)
  return (
    <Tabs
      screenOptions={{
        header: ({ options, route }) => (
          <ScreenHeader
            title={options.title ?? route.name}
            right={options.headerRight?.({ tintColor: theme.colors.blue, canGoBack: false })}
          />
        ),
        sceneStyle: { backgroundColor: theme.colors.paper },
        tabBarActiveTintColor: theme.colors.blue,
        tabBarInactiveTintColor: theme.colors.graphite,
        tabBarStyle: { backgroundColor: theme.colors.paper, borderTopColor: theme.colors.hairline },
        tabBarLabelStyle: { fontFamily: theme.fonts.uiMedium, fontSize: 11 },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Чат', tabBarIcon: tabIcon('chatbubbles-outline') }} />
      <Tabs.Screen name="schedule" options={{ title: 'Расписание', tabBarIcon: tabIcon('calendar-outline') }} />
      <Tabs.Screen
        name="drafts"
        options={{ title: 'Черновики', headerShown: false, tabBarIcon: tabIcon('document-text-outline') }}
      />
      <Tabs.Screen
        name="more"
        options={{ title: 'Ещё', headerShown: false, tabBarIcon: tabIcon('ellipsis-horizontal-circle-outline') }}
      />
    </Tabs>
  )
}
