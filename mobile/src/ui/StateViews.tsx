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
      {/* The web's empty state: centred, a 24 pt icon, the title and a muted line, 360 pt at most. */}
      <View testID={testID} style={[styles.empty, { gap: theme.space.lg, paddingVertical: theme.space.xxl }]}>
        <Ionicons name={icon} size={24} color={theme.colors.graphite} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <View style={{ gap: theme.space.xs }}>
          <AppText variant="heading" accessibilityRole="header" style={styles.centred}>
            {title}
          </AppText>
          {description ? (
            <AppText tone="graphite" style={styles.centred}>
              {description}
            </AppText>
          ) : null}
        </View>
        {action ? (
          <Button
            label={action.label}
            onPress={action.onPress}
            isLoading={action.isLoading}
            variant="secondary"
            style={styles.centredSelf}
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
            paddingVertical: theme.space.md,
            paddingHorizontal: theme.space.lg,
            borderRadius: theme.radius.banner,
            backgroundColor: theme.colors.errorMuted,
          },
        ]}>
        <Ionicons name="alert-circle" size={20} color={theme.colors.onErrorMuted} style={styles.bannerIcon}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <View style={{ flex: 1, gap: theme.space.xxs }}>
          <AppText variant="bodyStrong" style={{ color: theme.colors.onErrorMuted, fontFamily: theme.fonts.uiSemiBold }}>
            {title}
          </AppText>
          <AppText variant="caption" style={{ color: theme.colors.onErrorMuted }}>
            {errorMessage(error)}
          </AppText>
          {onRetry ? (
            <Button label="Повторить" variant="secondary" onPress={() => asked.retry(onRetry)} isLoading={isRetrying} style={{ marginTop: theme.space.xs }} />
          ) : null}
        </View>
      </View>
    </Frame>
  )
}

const styles = StyleSheet.create({
  frame: { flexGrow: 1 },
  center: { alignItems: 'center', paddingVertical: 24 },
  banner: { flexDirection: 'row', alignItems: 'flex-start' },
  bannerIcon: { marginTop: 2 },
  empty: { alignItems: 'center', alignSelf: 'center', width: '100%', maxWidth: 360 },
  centred: { textAlign: 'center' },
  centredSelf: { alignSelf: 'center' },
})
