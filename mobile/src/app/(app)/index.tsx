// «Чат»: the conversation with the assistant arrives in a later version; the schedule works now.
import { router } from 'expo-router'

import { PlannedView } from '@/ui'

export default function ChatScreen() {
  return (
    <PlannedView
      description="Здесь будет разговор с помощником: спросить, что у вас сегодня, что сдавать по теме, подготовить задание, объявление или слайды. Под каждым ответом — линия хода: что помощник сделал для ответа."
      action={{ label: 'Открыть расписание', onPress: () => router.navigate('/schedule') }}
    />
  )
}
