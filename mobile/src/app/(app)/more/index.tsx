// «Ещё»: the sections that have no tab of their own, and «Выйти».
import { router, type Href } from 'expo-router'
import { ScrollView } from 'react-native'

import { forgetAllEdits } from '@/lib/unsavedEdits'
import { useSession } from '@/session'
import { useTheme } from '@/theme'
import { Row } from '@/ui'

const ENTRIES: { title: string; subtitle: string; href: Href }[] = [
  { title: 'Публикации', subtitle: 'Журнал опубликованного', href: '/more/publications' },
  { title: 'Работы', subtitle: 'Работы студентов и их проверка', href: '/more/submissions' },
  { title: 'Файлы', subtitle: 'Презентации, подготовленные помощником', href: '/more/files' },
  { title: 'Материалы', subtitle: 'Документы курсов', href: '/more/materials' },
  { title: 'Журнал действий', subtitle: 'Вызовы инструментов помощника', href: '/more/audit' },
  { title: 'Стенд', subtitle: 'Переключатели демо-стенда и квота модели', href: '/more/stand' },
]

export default function MoreScreen() {
  const theme = useTheme()
  const { teacher, signOut } = useSession()
  return (
    <ScrollView style={{ backgroundColor: theme.colors.paper }}>
      {ENTRIES.map(entry => (
        <Row key={entry.title} title={entry.title} subtitle={entry.subtitle} onPress={() => router.push(entry.href)} />
      ))}
      <Row
        title="Выйти"
        subtitle={teacher ? `Вы вошли как ${teacher.name}` : undefined}
        isDestructive
        onPress={() => {
          forgetAllEdits()
          signOut()
        }}
        accessibilityHint="Завершает сеанс и возвращает к выбору демо-роли"
      />
    </ScrollView>
  )
}
