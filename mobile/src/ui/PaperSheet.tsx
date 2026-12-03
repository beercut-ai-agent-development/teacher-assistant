import type { ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { useTheme } from '@/theme'

export interface PaperSheetProps {
  children: ReactNode
  /** Inner padding; `lg` (16 pt) by default. */
  padding?: number
  style?: StyleProp<ViewStyle>
  testID?: string
}

/**
 * A printed handout: square corners, a 1 pt edge, the sheet colour and the web's two-layer sheet
 * shadow. Drafts, previews, publications and materials put their bodies on it (in
 * `AppText variant="reading"`, Literata 16/24).
 */
export function PaperSheet({ children, padding, style, testID }: PaperSheetProps) {
  const theme = useTheme()
  return (
    <View
      testID={testID}
      style={[
        styles.sheet,
        {
          backgroundColor: theme.colors.sheet,
          borderColor: theme.colors.hairline,
          borderRadius: theme.radius.none,
          boxShadow: theme.shadow.sheet,
          padding: padding ?? theme.space.lg,
        },
        style,
      ]}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  sheet: { borderWidth: 1 },
})
