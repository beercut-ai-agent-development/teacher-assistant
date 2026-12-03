// «Вход»: the choice of a demo role, the access code and «Войти». The texts are the web client's.
// After a successful sign-in the root guard swaps this screen for the tabs.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ApiError, errorMessage } from '@/api/errors'
import { useHealth } from '@/api/queries'
import { formatStandTime } from '@/lib/format'
import { DEMO_ROLES, useSession, type DemoRole } from '@/session'
import { useTheme } from '@/theme'
import { AppText, Button, spoken, useAnnouncement } from '@/ui'

const PRODUCT_NAME = 'Помощник преподавателя'

function StatusDot({ color }: { color: string }) {
  return <View style={[styles.dot, { backgroundColor: color }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
}

function StandStatus() {
  const theme = useTheme()
  const health = useHealth()
  if (health.data) {
    return (
      <View style={styles.inline}>
        <StatusDot color={theme.colors.stamp} />
        <AppText variant="caption" tone="graphite" style={styles.flex}>
          Стенд работает, время стенда: {formatStandTime(health.data.now)}
        </AppText>
      </View>
    )
  }
  if (health.isError) {
    return (
      <View style={styles.inline}>
        <StatusDot color={theme.colors.redPen} />
        <AppText variant="caption" tone="graphite" style={styles.flex}>
          Сервер не отвечает. Войти получится, когда он запустится.
        </AppText>
      </View>
    )
  }
  return null
}

function RoleCard({ role, isSelected, onSelect }: { role: DemoRole; isSelected: boolean; onSelect: () => void }) {
  const theme = useTheme()
  const rights = role.canPublish ? 'Может публиковать' : 'Без права публикации'
  return (
    <Pressable
      onPress={onSelect}
      accessibilityRole="radio"
      accessibilityState={{ checked: isSelected }}
      accessibilityLabel={`${role.title}. ${role.courses.join('; ')}. ${rights}`}
      style={({ pressed }) => [
        styles.role,
        {
          gap: theme.space.sm,
          padding: theme.space.lg,
          borderRadius: theme.radius.card,
          borderColor: isSelected ? theme.colors.blue : theme.colors.hairline,
          // The same width in both states, so selecting a card does not shift its text.
          borderWidth: 2,
          backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.paper,
        },
      ]}>
      <View style={styles.inline}>
        <AppText variant="bodyStrong" style={styles.flex}>
          {role.title}
        </AppText>
        <Ionicons
          name={isSelected ? 'radio-button-on' : 'radio-button-off'}
          size={22}
          color={isSelected ? theme.colors.blue : theme.colors.controlBorder}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        />
      </View>
      <View style={{ gap: theme.space.xxs }}>
        {role.courses.map(course => (
          <AppText key={course} variant="caption" tone="graphite">
            {course}
          </AppText>
        ))}
      </View>
      <View style={styles.inline}>
        <StatusDot color={role.canPublish ? theme.colors.stamp : theme.colors.graphite} />
        <AppText variant="caption">{rights}</AppText>
      </View>
    </Pressable>
  )
}

export default function SignInScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { signIn } = useSession()

  const [roleId, setRoleId] = useState(DEMO_ROLES[0].id)
  const [accessCode, setAccessCode] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  useAnnouncement(codeError && `Код доступа: ${codeError}`)
  useAnnouncement(formError && spoken('Войти не удалось', formError))

  const submit = async () => {
    if (isSubmitting) return
    setIsSubmitting(true)
    setCodeError(null)
    setFormError(null)
    try {
      await signIn(roleId, accessCode.trim() || undefined)
    } catch (error) {
      const message = errorMessage(error)
      if (error instanceof ApiError && error.code === 'invalid_credentials') setCodeError(message)
      else setFormError(message)
      setIsSubmitting(false)
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.canvas }}
      contentContainerStyle={{
        paddingTop: insets.top + theme.space.xl,
        paddingBottom: insets.bottom + theme.space.xl,
        paddingHorizontal: theme.space.xl,
        gap: theme.space.xl,
      }}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets>
      <View style={{ gap: theme.space.md }}>
        <View
          style={[styles.mark, { backgroundColor: theme.colors.blue, borderRadius: theme.radius.control }]}
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="school-outline" size={22} color={theme.colors.onBlue} />
        </View>
        <Animated.View entering={FadeIn.duration(500)}>
          <AppText variant="display" accessibilityRole="header">
            {PRODUCT_NAME}
          </AppText>
        </Animated.View>
        <AppText tone="graphite">
          Готовит планы занятий, задания, объявления и слайды по материалам ваших курсов и публикует их только после
          вашего подтверждения.
        </AppText>
        {/* The server's state stays in view above the form, without scrolling. */}
        <StandStatus />
      </View>

      <View
        style={{
          gap: theme.space.lg,
          padding: theme.space.lg,
          borderRadius: theme.radius.hero,
          borderWidth: 1,
          borderColor: theme.colors.hairline,
          backgroundColor: theme.colors.glass,
          boxShadow: theme.shadow.hero,
        }}>
        <View style={{ gap: theme.space.xs }}>
          <AppText variant="subtitle" accessibilityRole="header">
            Войти в демо-роль
          </AppText>
          <AppText variant="caption" tone="graphite">
            Роль определяет курсы, которые вы видите, и право публиковать.
          </AppText>
        </View>

        <View accessibilityRole="radiogroup" accessibilityLabel="Демо-роль" style={{ gap: theme.space.md }}>
          {DEMO_ROLES.map(role => (
            <RoleCard key={role.id} role={role} isSelected={roleId === role.id} onSelect={() => setRoleId(role.id)} />
          ))}
        </View>

        <View style={{ gap: theme.space.xs }}>
          <AppText variant="label" nativeID="access-code-label">
            Код доступа
          </AppText>
          <TextInput
            value={accessCode}
            onChangeText={value => {
              setAccessCode(value)
              setCodeError(null)
            }}
            onSubmitEditing={() => void submit()}
            secureTextEntry
            maxFontSizeMultiplier={2.4}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            returnKeyType="go"
            accessibilityLabel="Код доступа"
            accessibilityLabelledBy="access-code-label"
            accessibilityHint="Нужен, только если на стенде задан код доступа."
            placeholder="Необязательно"
            placeholderTextColor={theme.colors.quiet}
            selectionColor={theme.colors.focus}
            style={[
              theme.type.body,
              styles.input,
              {
                color: theme.colors.ink,
                backgroundColor: theme.colors.control,
                borderColor: codeError ? theme.colors.redPen : theme.colors.controlBorder,
                borderRadius: theme.radius.control,
                minHeight: theme.touchTarget,
                paddingHorizontal: theme.space.md,
              },
            ]}
          />
          {codeError ? (
            <AppText variant="caption" tone="redPen" accessibilityRole="alert" accessibilityLiveRegion="polite">
              {codeError}
            </AppText>
          ) : (
            <AppText variant="caption" tone="graphite">
              Нужен, только если на стенде задан код доступа.
            </AppText>
          )}
        </View>

        {formError ? (
          <View
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={[
              {
                paddingVertical: theme.space.md,
                paddingHorizontal: theme.space.lg,
                gap: theme.space.xxs,
                borderRadius: theme.radius.banner,
                backgroundColor: theme.colors.errorMuted,
              },
            ]}>
            <AppText variant="bodyStrong" style={{ color: theme.colors.onErrorMuted, fontFamily: theme.fonts.uiSemiBold }}>
              Войти не удалось
            </AppText>
            <AppText variant="caption" style={{ color: theme.colors.onErrorMuted }}>{formError}</AppText>
          </View>
        ) : null}

        <Button label="Войти" isFullWidth isLoading={isSubmitting} onPress={() => void submit()} />
      </View>

    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  role: {},
  mark: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, paddingVertical: 10 },
})
