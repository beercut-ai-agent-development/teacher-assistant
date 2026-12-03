// How far the tab bar reaches into a screen of a tab, from the bottom. On iOS the system bar floats
// over the screen (Liquid Glass on iOS 26 and later) and every tab has its own safe area, whose
// bottom inset ends at the top of the bar: a list pads its end by it, so it scrolls under the bar
// and its last row still stops above it. On Android the tab is laid out above its bar already.
import { Platform } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

export function useTabBarInset(): number {
  const { bottom } = useSafeAreaInsets()
  return Platform.OS === 'ios' ? bottom : 0
}
