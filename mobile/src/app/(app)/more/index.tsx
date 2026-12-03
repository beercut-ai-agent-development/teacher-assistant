import { router } from 'expo-router'
import { ScrollView, View, useWindowDimensions } from 'react-native'

import { WorkspaceTile } from '@/components/WorkspaceTile'
import { forgetAllEdits } from '@/lib/unsavedEdits'
import { useSession } from '@/session'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'
import { AppText, Row, Section } from '@/ui'

export default function MoreScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  const { teacher, signOut } = useSession()
  const { width, fontScale } = useWindowDimensions()
  const columns = width >= 340 && fontScale <= 1.4

  return (
    <ScrollView contentContainerStyle={{ padding: theme.space.lg, paddingBottom: theme.space.lg + tabBarInset, gap: theme.space.lg }}>
      <View style={{ gap: theme.space.sm }}>
        <AppText variant="heading" accessibilityRole="header">Материалы и документы</AppText>
        <View style={{ flexDirection: columns ? 'row' : 'column', gap: theme.space.sm }}>
          <WorkspaceTile title="Материалы" subtitle="Лекции и практики" icon="library-outline" background="lavender"
            onPress={() => router.push('/more/materials')} />
          <WorkspaceTile title="Файлы" subtitle="Готовые презентации" icon="easel-outline" background="mint" accent="stamp"
            onPress={() => router.push('/more/files')} />
        </View>
        <View style={{ flexDirection: columns ? 'row' : 'column', gap: theme.space.sm }}>
          <WorkspaceTile title="Черновики" subtitle="Планы и задания" icon="document-text-outline" background="sand"
            onPress={() => router.push('/drafts')} />
          <WorkspaceTile title="Публикации" subtitle="Что уже отправлено" icon="paper-plane-outline" background="lavender"
            onPress={() => router.push('/more/publications')} />
        </View>
      </View>
      <View style={{ gap: theme.space.sm }}>
        <AppText variant="heading" accessibilityRole="header">Стенд и аккаунт</AppText>
        <View style={{ flexDirection: columns ? 'row' : 'column', gap: theme.space.sm }}>
          <WorkspaceTile title="Журнал действий" icon="time-outline" onPress={() => router.push('/more/audit')} />
          <WorkspaceTile title="Стенд" icon="options-outline" onPress={() => router.push('/more/stand')} />
        </View>
        <Section>
          <Row title="Выйти" subtitle={teacher ? `Вы вошли как ${teacher.name}` : undefined} isDestructive
            onPress={() => { forgetAllEdits(); signOut() }}
            accessibilityHint="Завершает сеанс и возвращает к выбору демо-роли" />
        </Section>
      </View>
    </ScrollView>
  )
}
