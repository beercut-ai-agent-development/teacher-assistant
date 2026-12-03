// A paper section on the canvas: the web's `.reload-screen` and the inset-grouped list of iOS.
// `Section` holds static content; a long list draws its rows as `SectionItem`s, the first one
// opening the section and the last one closing it.
import type { ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { useTheme } from '@/theme'

export interface SectionProps {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  testID?: string
}

export function Section({ children, style, testID }: SectionProps) {
  const theme = useTheme()
  // The shadow is on the outer view: clipping the rows to the corners would clip it too.
  return (
    <View testID={testID} style={[{ borderRadius: theme.radius.screen, boxShadow: theme.shadow.card }, style]}>
      <View
        style={{
          borderRadius: theme.radius.screen,
          borderWidth: 1,
          borderColor: theme.colors.hairline,
          backgroundColor: theme.colors.paper,
          overflow: 'hidden',
        }}>
        {/* The last row's separator would double the section's edge: it is tucked under it. */}
        <View style={styles.tuck}>{children}</View>
      </View>
    </View>
  )
}

export interface SectionItemProps {
  children: ReactNode
  isFirst: boolean
  isLast: boolean
}

export function SectionItem({ children, isFirst, isLast }: SectionItemProps) {
  const theme = useTheme()
  const corner = theme.radius.screen
  return (
    <View
      style={{
        marginHorizontal: theme.space.lg,
        backgroundColor: theme.colors.paper,
        borderColor: theme.colors.hairline,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderTopWidth: isFirst ? 1 : 0,
        borderBottomWidth: isLast ? 1 : 0,
        borderTopLeftRadius: isFirst ? corner : 0,
        borderTopRightRadius: isFirst ? corner : 0,
        borderBottomLeftRadius: isLast ? corner : 0,
        borderBottomRightRadius: isLast ? corner : 0,
        overflow: 'hidden',
      }}>
      <View style={isLast ? styles.tuck : null}>{children}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  tuck: { marginBottom: -StyleSheet.hairlineWidth },
})
