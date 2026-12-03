// The four tabs as the system draws them: a real `UITabBarController` (the floating Liquid Glass
// bar on iOS 26 and later) and the Material bar on Android. SF Symbols on iOS, the same Ionicons as
// before on Android; the app's action colour marks the chosen tab. The bar has no header: «Чат» and
// «Расписание» draw their `ScreenHeader` themselves, «Работы» and «Ещё» have their own stacks.
// On iOS the screens pad their own ends by the bar (`useTabBarInset`), so the system does not
// also push the first scroll view of a pushed screen up by it.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Platform } from 'react-native'
import { NativeTabs } from 'expo-router/native-tabs'

import { useTheme } from '@/theme'

export default function AppTabsLayout() {
  const theme = useTheme()
  const contentStyle = { backgroundColor: theme.colors.canvas }
  const ownInsets = Platform.OS === 'ios'
  return (
    <NativeTabs tintColor={theme.colors.blue}>
      <NativeTabs.Trigger name="index" contentStyle={contentStyle} disableAutomaticContentInsets={ownInsets}>
        <NativeTabs.Trigger.Label>Чат</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }}
          src={{
            default: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="chatbubbles-outline" />,
            selected: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="chatbubbles" />,
          }}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="schedule" contentStyle={contentStyle} disableAutomaticContentInsets={ownInsets}>
        <NativeTabs.Trigger.Label>Расписание</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="calendar"
          src={{
            default: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="calendar-outline" />,
            selected: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="calendar" />,
          }}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="submissions" contentStyle={contentStyle} disableAutomaticContentInsets={ownInsets}>
        <NativeTabs.Trigger.Label>Работы</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'tray.full', selected: 'tray.full.fill' }}
          src={{
            default: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="clipboard-outline" />,
            selected: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="clipboard" />,
          }}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more" contentStyle={contentStyle} disableAutomaticContentInsets={ownInsets}>
        <NativeTabs.Trigger.Label>Ещё</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'ellipsis.circle', selected: 'ellipsis.circle.fill' }}
          src={{
            default: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="ellipsis-horizontal-circle-outline" />,
            selected: <NativeTabs.Trigger.VectorIcon family={Ionicons} name="ellipsis-horizontal-circle" />,
          }}
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
