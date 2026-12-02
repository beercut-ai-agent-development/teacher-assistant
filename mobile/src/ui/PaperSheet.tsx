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
 * A printed handout: square corners, a hairline border, the paper colour. Drafts, previews,
 * publications and materials put their bodies on it (in `AppText variant="reading"`).
 */
export function PaperSheet({ children, padding, style, testID }: PaperSheetProps) {
  const theme = useTheme()
  return (
    <View
      testID={testID}
      style={[
        styles.sheet,
        {
          backgroundColor: theme.colors.paper,
          borderColor: theme.colors.hairline,
          borderRadius: theme.radius.none,
          padding: padding ?? theme.space.lg,
        },
        style,
      ]}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  sheet: { borderWidth: StyleSheet.hairlineWidth * 2 },
})
