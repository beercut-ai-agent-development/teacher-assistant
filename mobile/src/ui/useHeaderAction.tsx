// An action an editor puts at the end of its screen's header while it is open («Сохранить»), so
// the keyboard can never cover it. The header loses it again when the editor closes. The header is
// told again only when the action's look changes (busy, disabled); a tap always runs the editor's
// latest handler, so it never saves an older state of the form.
import { useNavigation } from 'expo-router'
import { useEffect, useRef } from 'react'

import { Button } from './Button'

export interface HeaderAction {
  label: string
  onPress: () => void
  isLoading?: boolean
  disabled?: boolean
  testID?: string
}

export function useHeaderAction(action: HeaderAction | null) {
  const navigation = useNavigation()
  // The navigation object may be a new one after its options change: kept in a ref, so telling
  // the header never starts another round of telling it.
  const nav = useRef(navigation)
  const press = useRef(action?.onPress)
  useEffect(() => {
    nav.current = navigation
    press.current = action?.onPress
  })
  const isShown = action !== null
  const label = action?.label ?? ''
  const isLoading = action?.isLoading ?? false
  const disabled = action?.disabled ?? false
  const testID = action?.testID
  useEffect(() => {
    if (!isShown) return
    nav.current.setOptions({
      headerRight: () => (
        <Button testID={testID} label={label} variant="ghost" isLoading={isLoading} disabled={disabled} onPress={() => press.current?.()} />
      ),
    })
  }, [isShown, label, isLoading, disabled, testID])
  useEffect(() => {
    if (!isShown) return
    const target = nav.current
    return () => target.setOptions({ headerRight: undefined })
  }, [isShown])
}
