// Stack options shared by the tab stacks («Черновики», «Ещё»): our header with «Назад» on pushed screens.
import type { NativeStackHeaderProps } from 'expo-router'

import { ScreenHeader } from '@/ui'

export function stackHeader({ options, route, back, navigation }: NativeStackHeaderProps) {
  return <ScreenHeader title={options.title ?? route.name} onBack={back ? () => navigation.goBack() : undefined} />
}
