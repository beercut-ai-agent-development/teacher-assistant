// «Новый документ»: course, title (the address is made from it) and the Markdown text. An address
// the course already has is refused before sending, since `PUT` would replace that document.
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout'
import { Selector } from '@astryxdesign/core/Selector'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { usePutMaterial } from '../../api/queries'
import type { CourseInfo, DocumentInfo } from '../../api/types'
import { documentHref } from '../../app/links'
import { slugify } from './anchors'

export function NewDocumentDialog({
  isOpen,
  onClose,
  courses,
  documents,
}: {
  isOpen: boolean
  onClose: () => void
  courses: CourseInfo[]
  documents: DocumentInfo[]
}) {
  const navigate = useNavigate()
  const put = usePutMaterial()
  const [courseId, setCourseId] = useState<string>(courses[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [markdown, setMarkdown] = useState('')
  const [titleError, setTitleError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const slug = slugify(title)
  const course = courseId || courses[0]?.id || ''

  const create = () => {
    setError(null)
    if (!title.trim()) {
      setTitleError('Укажите название документа.')
      return
    }
    if (!slug) {
      setTitleError('В названии нужны буквы или цифры: из него складывается адрес документа.')
      return
    }
    if (documents.some(doc => doc.course_id === course && doc.slug === slug)) {
      setTitleError('В этом курсе уже есть документ с таким адресом. Измените название.')
      return
    }
    setTitleError(null)
    put.mutate(
      { courseId: course, slug, body: { title: title.trim(), markdown } },
      {
        onSuccess: () => {
          onClose()
          void navigate(documentHref({ course_id: course, slug }))
        },
        onError: e => setError(e.message),
      },
    )
  }

  return (
    <Dialog isOpen={isOpen} onOpenChange={open => !open && onClose()} width={640} purpose="form">
      <Layout
        header={<DialogHeader title="Новый документ" onOpenChange={open => !open && onClose()} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Selector
                indicatorPosition="start"
                label="Курс"
                options={courses.map(c => ({ value: c.id, label: c.title }))}
                value={course}
                onChange={value => value && setCourseId(value)}
                width="100%"
              />
              <TextInput
                label="Название"
                value={title}
                onChange={value => {
                  setTitle(value)
                  setTitleError(null)
                }}
                description={slug ? `Адрес документа: ${course}/${slug}` : 'Из названия складывается адрес документа.'}
                status={titleError ? { type: 'error', message: titleError } : undefined}
                width="100%"
              />
              <TextArea
                label="Текст документа"
                description="Markdown: разделы начинаются с «## »."
                value={markdown}
                onChange={setMarkdown}
                rows={10}
                width="100%"
              />
              {error && <Banner status="error" title="Документ не создан" description={error} />}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Не создавать" onClick={onClose} isDisabled={put.isPending} />
              <Button label="Создать" variant="primary" isLoading={put.isPending} onClick={create} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  )
}
