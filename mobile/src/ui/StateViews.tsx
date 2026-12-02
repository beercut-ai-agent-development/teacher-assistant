// Loading, empty and error states of every list and screen. Each says what is happening in a
// sentence; the empty and error states offer the next action when there is one.
import type { ComponentProps } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'

import { errorMessage } from '@/api/errors'
import { useTheme } from '@/theme'
import { spoken, useAnnouncement, useRetry } from './announce'
import { AppText } from './AppText'
import { Button } from './Button'

type IconName = ComponentProps<typeof Ionicons>['name']

export interface StateAction {
  label: string
  onPress: () => void
  isLoading?: boolean
}

function Frame({ children }: { children: React.ReactNode }) {
  const theme = useTheme()
  return <View style={[styles.frame, { padding: theme.space.xl, gap: theme.space.md }]}>{children}</View>
}

export interface LoadingViewProps {
  /** What is loading, for screen readers and as a quiet caption: «Загружаю расписание». */
  label: string
}

export function LoadingView({ label }: LoadingViewProps) {
  const theme = useTheme()
  return (
    <Frame>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.center}>
        <ActivityIndicator color={theme.colors.blue} />
        <AppText variant="caption" tone="graphite" style={{ marginTop: theme.space.sm }}>
          {label}
        </AppText>
      </View>
    </Frame>
  )
}

export interface EmptyViewProps {
  title: string
  description?: string
  icon?: IconName
  action?: StateAction
  testID?: string
}

export function EmptyView({ title, description, icon = 'document-text-outline', action, testID }: EmptyViewProps) {
  const theme = useTheme()
  return (
    <Frame>
      <View testID={testID} style={{ gap: theme.space.sm }}>
        <Ionicons name={icon} size={28} color={theme.colors.graphite} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <AppText variant="heading" accessibilityRole="header">
          {title}
        </AppText>
        {description ? <AppText tone="graphite">{description}</AppText> : null}
        {action ? (
          <Button
            label={action.label}
            onPress={action.onPress}
            isLoading={action.isLoading}
            variant="secondary"
            style={{ marginTop: theme.space.sm }}
          />
        ) : null}
      </View>
    </Frame>
  )
}

export interface ErrorViewProps {
  /** What failed: «Не удалось загрузить расписание». */
  title: string
  /** The error thrown; its sentence comes from `errorMessage` (the server's, when it sent one). */
  error: unknown
  onRetry?: () => void
  isRetrying?: boolean
  testID?: string
}

export function ErrorView({ title, error, onRetry, isRetrying, testID }: ErrorViewProps) {
  const theme = useTheme()
  const asked = useRetry(error)
  useAnnouncement(asked.isAsked ? null : spoken(title, errorMessage(error)))
  return (
    <Frame>
      <View
        testID={testID}
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        style={[
          styles.banner,
          {
            gap: theme.space.sm,
            padding: theme.space.lg,
            borderRadius: theme.radius.control,
            backgroundColor: theme.colors.redPenWash,
            borderLeftColor: theme.colors.redPen,
          },
        ]}>
        <AppText variant="bodyStrong" tone="redPen">
          {title}
        </AppText>
        <AppText>{errorMessage(error)}</AppText>
        {onRetry ? (
          <Button label="Повторить" variant="secondary" onPress={() => asked.retry(onRetry)} isLoading={isRetrying} style={{ marginTop: theme.space.xs }} />
        ) : null}
      </View>
    </Frame>
  )
}

const styles = StyleSheet.create({
  frame: { flexGrow: 1 },
  center: { alignItems: 'center', paddingVertical: 24 },
  banner: { borderLeftWidth: 3 },
})
