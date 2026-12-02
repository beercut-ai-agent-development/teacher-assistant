// Every version of a draft, newest first; any one opens for reading.
import Ionicons from '@expo/vector-icons/Ionicons'
import { View } from 'react-native'

import type { DraftVersion } from '@/api/types'
import { formatDayTime } from '@/lib/format'
import { useTheme } from '@/theme'
import { AppText, Row } from '@/ui'

export interface VersionsProps {
  versions: DraftVersion[]
  currentVersion: number
  shownVersion: number
  onShow: (version: number) => void
  /** While the editor is open the list waits, so a tap never drops what is being typed. */
  isDisabled?: boolean
}

export function Versions({ versions, currentVersion, shownVersion, onShow, isDisabled = false }: VersionsProps) {
  const theme = useTheme()
  return (
    <View style={{ gap: theme.space.xs }}>
      <AppText variant="heading" accessibilityRole="header" style={{ paddingHorizontal: theme.space.lg }}>
        Версии
      </AppText>
      <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.hairline }}>
        {versions.map(version => {
          const isShown = version.version === shownVersion
          return (
            <Row
              key={version.version}
              testID={`version-${version.version}`}
              title={`Версия ${version.version}`}
              subtitle={`${formatDayTime(version.created_at)}${version.version === currentVersion ? ', текущая' : ''}`}
              accessibilityHint={isShown ? 'Эта версия открыта' : 'Открывает версию для чтения'}
              onPress={isDisabled ? undefined : () => onShow(version.version)}
              trailing={
                isShown ? (
                  <Ionicons
                    name="eye-outline"
                    size={20}
                    color={theme.colors.blue}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  />
                ) : undefined
              }
            />
          )
        })}
      </View>
    </View>
  )
}
