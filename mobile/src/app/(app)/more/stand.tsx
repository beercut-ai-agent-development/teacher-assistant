// «Стенд»: the reset of the demo set (with a confirmation), the simulated failures, the model
// quota and the stand time; the sections live in components/stand.
import { ScrollView } from 'react-native'

import { FailureSwitches, ModelQuota, ResetSection, Section, StandTime } from '@/components/stand/StandSections'
import { useTabBarInset } from '@/navigation/tab-bar-inset'
import { useTheme } from '@/theme'

export default function StandScreen() {
  const theme = useTheme()
  const tabBarInset = useTabBarInset()
  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.paper }}
      contentContainerStyle={{ paddingHorizontal: theme.space.lg, paddingBottom: theme.space.xxl + tabBarInset }}>
      <ResetSection />
      <Section title="Имитация сбоев" description="Каждый переключатель действует сразу и для всех, кто работает со стендом.">
        <FailureSwitches />
      </Section>
      <Section title="Квота модели" description="Сколько запросов и токенов осталось у команды, как сообщил шлюз.">
        <ModelQuota />
      </Section>
      <Section title="Время стенда" description="Стенд живёт по своим часам, а не по часам вашего телефона.">
        <StandTime />
      </Section>
    </ScrollView>
  )
}

