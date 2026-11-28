// The documents of the teacher's courses, grouped by course, and «Новый документ».
import { useMemo, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { List, ListItem } from '@astryxdesign/core/List'
import { VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { CloudIcon, FolderOpenIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../../api/client'
import { useMaterials, useMe } from '../../api/queries'
import { ScreenFrame } from '../../app/ScreenFrame'
import { courseTitle } from '../../app/courses'
import { formatDayTime } from '../../app/format'
import { documentKindLabel } from '../../app/labels'
import { documentHref } from '../../app/links'
import { LoadFailed, LoadingRows } from '../../components/states'
import { NewDocumentDialog } from './NewDocumentDialog'

function Unavailable({ onRetry, isRetrying }: { onRetry: () => void; isRetrying: boolean }) {
  return (
    <EmptyState
      headingLevel={2}
      icon={<Icon icon={CloudIcon} size="lg" />}
      title="Материалы сейчас недоступны"
      description="Хранилище материалов не ответило. Повторите чуть позже или выключите сбой на экране «Стенд»."
      actions={<Button label="Повторить" variant="secondary" isLoading={isRetrying} onClick={onRetry} />}
    />
  )
}

export function DocumentList() {
  const materials = useMaterials()
  const me = useMe()
  const courses = useMemo(() => me.data?.courses ?? [], [me.data])
  const [isCreating, setIsCreating] = useState(false)
  const documents = useMemo(() => materials.data?.documents ?? [], [materials.data])

  const byCourse = useMemo(() => {
    const ids = [...new Set([...courses.map(c => c.id), ...documents.map(d => d.course_id)])]
    return ids
      .map(id => ({ id, title: courseTitle(courses, id), documents: documents.filter(d => d.course_id === id) }))
      .filter(group => group.documents.length)
  }, [courses, documents])

  const error = materials.error
  let content
  if (materials.isPending) {
    content = <LoadingRows label="Загружаю материалы" rows={2} padding={0} />
  } else if (error instanceof ApiError && error.code === 'source_unavailable') {
    content = <Unavailable onRetry={() => void materials.refetch()} isRetrying={materials.isFetching} />
  } else if (error) {
    content = <LoadFailed title="Не удалось загрузить материалы" error={error} onRetry={() => void materials.refetch()} padding={0} />
  } else if (!byCourse.length) {
    content = (
      <EmptyState
        headingLevel={2}
        icon={<Icon icon={FolderOpenIcon} size="lg" />}
        title="Документов пока нет"
        description="Добавьте лекцию, практику или методические указания кнопкой «Новый документ»."
      />
    )
  } else {
    content = (
      <VStack gap={8}>
        {byCourse.map(group => (
          <VStack key={group.id} gap={2}>
            <Heading level={2}>{group.title}</Heading>
            <List hasDividers edge="flush">
              {group.documents.map(doc => (
                <ListItem
                  key={doc.slug}
                  label={doc.title}
                  href={documentHref(doc)}
                  description={
                    <Text type="supporting" color="secondary">
                      {documentKindLabel(doc.kind)}, изменён {formatDayTime(doc.updated_at)}
                    </Text>
                  }
                />
              ))}
            </List>
          </VStack>
        ))}
      </VStack>
    )
  }

  return (
    <ScreenFrame
      title="Материалы"
      description="Лекции, практики и методические указания, на которые помощник ссылается в ответах"
      actions={
        <Button
          label="Новый документ"
          variant="secondary"
          isDisabled={!courses.length}
          onClick={() => setIsCreating(true)}
        />
      }
      contentWidth={960}>
      {content}
      {isCreating && (
        <NewDocumentDialog isOpen onClose={() => setIsCreating(false)} courses={courses} documents={documents} />
      )}
    </ScreenFrame>
  )
}

