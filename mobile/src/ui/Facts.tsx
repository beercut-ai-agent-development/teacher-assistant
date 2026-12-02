// Label and value pairs, one per line: «Курс — Базы данных». The label is quiet, the value is ink.
import { StyleSheet, useWindowDimensions, View } from 'react-native'

import { useTheme } from '@/theme'
import { AppText } from './AppText'

export interface FactsProps {
  items: { label: string; value: string }[]
  testID?: string
}

export function Facts({ items, testID }: FactsProps) {
  const theme = useTheme()
  // At large text sizes the label stands above its value, so the value keeps the full width.
  const isStacked = useWindowDimensions().fontScale > 1.35
  return (
    <View testID={testID} style={{ gap: theme.space.sm }}>
      {items.map(item => (
        <View
          key={item.label}
          style={isStacked ? null : [styles.row, { gap: theme.space.md }]} accessible accessibilityLabel={`${item.label}: ${item.value}`}>
          <AppText variant="caption" tone="graphite" style={isStacked ? null : styles.label}>
            {item.label}
          </AppText>
          <AppText style={isStacked ? null : styles.value} tabular>
            {item.value}
          </AppText>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline' },
  label: { minWidth: 112 },
  value: { flex: 1, minWidth: 160 },
})
