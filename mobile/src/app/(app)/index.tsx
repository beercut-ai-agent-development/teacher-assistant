// «Чат»: the conversation with the assistant arrives in the next version; the schedule works now.
// A work attached from «Работы» («Проверить») arrives here as the route parameter `submissionId`.
import { router, useLocalSearchParams } from 'expo-router'

import { useSubmission } from '@/api/queries'
import { readAttachedWork } from '@/lib/attachedWork'
import { PlannedView } from '@/ui'

const ABOUT =
  'Здесь будет разговор с помощником: спросить, что у вас сегодня, что сдавать по теме, подготовить задание, объявление или слайды. Под каждым ответом — линия хода: что помощник сделал для ответа.'

function AttachedWorkNote({ id }: { id: string }) {
  const work = useSubmission(id)
  const name = work.data?.name ?? id
  return (
    <PlannedView
      description={`${ABOUT}\n\nПрикреплена работа «${name}»: её можно будет проверить по критериям курса, когда появится разговор.`}
      action={{ label: 'Открыть расписание', onPress: () => router.navigate('/schedule') }}
    />
  )
}

export default function ChatScreen() {
  const attached = readAttachedWork(useLocalSearchParams())
  if (attached) return <AttachedWorkNote id={attached} />
  return <PlannedView description={ABOUT} action={{ label: 'Открыть расписание', onPress: () => router.navigate('/schedule') }} />
}
