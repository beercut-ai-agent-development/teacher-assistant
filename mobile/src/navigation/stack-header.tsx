// Stack options shared by the stacks of «Черновики» (pushed over the tabs) and «Ещё»: our header with
// «Назад» wherever the native stack offers a way back (a pushed screen, or the drafts' first screen
// over the tabs) and the screen's `headerRight` at the end of the title row.
import type { NativeStackHeaderProps } from 'expo-router'

import { useTheme } from '@/theme'
import { ScreenHeader } from '@/ui'

export interface StackHeaderOptions {
  /** The model part of the status line; off where a screen needs the room. */
  withModel?: boolean
}

function StackHeader({ options, route, back, navigation, withModel = true }: NativeStackHeaderProps & StackHeaderOptions) {
  const theme = useTheme()
  const right = options.headerRight?.({ tintColor: theme.colors.blue, canGoBack: Boolean(back) })
  return (
    <ScreenHeader
      title={options.title ?? route.name}
      onBack={back ? () => navigation.goBack() : undefined}
      right={right}
      withModel={withModel}
    />
  )
}

export function stackHeader(props: NativeStackHeaderProps) {
  return <StackHeader {...props} />
}

/** A stack header with options, for `options={{ header: stackHeaderWith({ withModel: false }) }}`. */
export function stackHeaderWith(extra: StackHeaderOptions) {
  return function StackHeaderWith(props: NativeStackHeaderProps) {
    return <StackHeader {...props} {...extra} />
  }
}
