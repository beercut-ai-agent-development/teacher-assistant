// One draft: the sheet, its versions, the editor and the publication, on a scroll view that keeps
// the field being typed in above the keyboard.
import { useLocalSearchParams } from 'expo-router'
import { useRef, type ComponentRef } from 'react'
import { RefreshControl } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useDraft, useDraftVersions } from '@/api/queries'
import { DraftSheet } from '@/components'
import { useTheme } from '@/theme'

export default function DraftScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const draft = useDraft(id)
  const versions = useDraftVersions(id)
  const scroll = useRef<ComponentRef<typeof KeyboardAwareScrollView>>(null)
  return (
    <KeyboardAwareScrollView
      ref={scroll}
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ paddingTop: theme.space.lg, paddingBottom: insets.bottom + theme.space.xxl }}
      // Room for the buttons under the field being typed in (the deadline sits above «Сохранить»).
      bottomOffset={theme.touchTarget * 2 + theme.space.xl}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      refreshControl={
        <RefreshControl
          refreshing={draft.isRefetching}
          onRefresh={() => {
            void draft.refetch()
            void versions.refetch()
          }}
          tintColor={theme.colors.blue}
        />
      }>
      <DraftSheet
        key={id}
        draftId={id}
        // After a save or a cancel the sheet starts at its top, where «Сохранено, версия N» is.
        onEditingChange={isEditing => {
          if (!isEditing) scroll.current?.scrollTo({ y: 0, animated: false })
        }}
      />
    </KeyboardAwareScrollView>
  )
}
