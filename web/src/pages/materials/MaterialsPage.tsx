// «Материалы»: the course documents by course, one document's reading view with its section
// anchors, and the editor of its Markdown (Astryx `documentation-technical` template for the
// reading column; the list of documents is rows per course). Saving replaces the whole document.
import { useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout'
import { List, ListItem } from '@astryxdesign/core/List'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Selector } from '@astryxdesign/core/Selector'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { CloudIcon, DocumentMagnifyingGlassIcon, FolderOpenIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../../api/client'
import { useMaterial, useMaterials, useMe, usePutMaterial } from '../../api/queries'
import type { CourseInfo, DocumentContent, DocumentInfo } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { formatDayTime } from '../../app/format'
import { documentKindLabel } from '../../app/labels'
import { Sheet } from '../../components/Sheet'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'
import { sectionAnchors, slugify, type SectionAnchor } from './anchors'

const documentHref = (doc: { course_id: string; slug: string }) =>
  `/materials/${encodeURIComponent(doc.course_id)}/${encodeURIComponent(doc.slug)}`

function courseTitle(courses: CourseInfo[], id: string) {
  return courses.find(course => course.id === id)?.title ?? id
}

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

// ─── New document ────────────────────────────────────────────────────────────

function NewDocumentDialog({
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

// ─── List of documents ───────────────────────────────────────────────────────

function DocumentList() {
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
    content = (
      <VStack gap={3} role="status" aria-busy="true" aria-label="Загружаю материалы">
        <Skeleton height={48} />
        <Skeleton height={48} />
      </VStack>
    )
  } else if (error instanceof ApiError && error.code === 'source_unavailable') {
    content = <Unavailable onRetry={() => void materials.refetch()} isRetrying={materials.isFetching} />
  } else if (error) {
    content = (
      <Banner
        status="error"
        title="Не удалось загрузить материалы"
        description={error.message}
        endContent={<Button label="Повторить" size="sm" onClick={() => void materials.refetch()} />}
      />
    )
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

// ─── One document ────────────────────────────────────────────────────────────

function Anchors({ anchors, selected }: { anchors: SectionAnchor[]; selected: string | null }) {
  return (
    <VStack gap={2}>
      <Heading level={2}>Разделы</Heading>
      <Text type="supporting" color="secondary">
        На раздел ссылается источник в ответе помощника: [1] открывает раздел с этим адресом.
      </Text>
      <List density="compact" edge="flush" hasDividers>
        {anchors.map(section => (
          <ListItem
            key={section.anchor}
            label={section.title ?? 'Вступление'}
            isSelected={section.anchor === selected}
            description={
              <Text type="code" color="secondary" wordBreak="break-all">
                {section.anchor}
              </Text>
            }
          />
        ))}
      </List>
    </VStack>
  )
}

function DocumentEditor({
  document,
  onSaved,
  onClose,
}: {
  document: DocumentContent
  onSaved: (anchors: string[], markdown: string) => void
  onClose: () => void
}) {
  const [markdown, setMarkdown] = useState(document.markdown)
  const [error, setError] = useState<string | null>(null)
  const put = usePutMaterial()

  const save = () => {
    if (markdown === document.markdown) {
      onClose()
      return
    }
    setError(null)
    put.mutate(
      { courseId: document.course_id, slug: document.slug, body: { markdown } },
      { onSuccess: response => onSaved(response.anchors, markdown), onError: e => setError(e.message) },
    )
  }

  return (
    <VStack gap={4}>
      <TextArea
        label="Текст документа"
        description="Markdown. Сохранение заменяет весь документ; помощник сразу ищет по новому тексту."
        value={markdown}
        onChange={setMarkdown}
        rows={24}
        hasSpellCheck={false}
        width="100%"
      />
      {error && <Banner status="error" title="Не сохранено" description={error} />}
      <HStack gap={2} wrap="wrap">
        <Button label="Сохранить" variant="primary" isLoading={put.isPending} onClick={save} />
        <Button label="Отменить правку" isDisabled={put.isPending} onClick={onClose} />
      </HStack>
    </VStack>
  )
}

function DocumentPage({ courseId, slug }: { courseId: string; slug: string }) {
  const location = useLocation()
  const doc = useMaterial(courseId, slug)
  const me = useMe()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  // The server's anchors for the text it saved last; shown instead of the computed ones.
  const [saved, setSaved] = useState<{ markdown: string; anchors: string[] } | null>(null)
  const selected = location.hash ? `${courseId}/${slug}${decodeURIComponent(location.hash)}` : null

  const back = <Button label="Все материалы" variant="ghost" href="/materials" />

  if (doc.isPending) {
    return (
      <ScreenFrame title="Документ" description="Загружаю документ" actions={back} contentWidth={1200}>
        <VStack gap={3} role="status" aria-busy="true" aria-label="Загружаю документ">
          <Skeleton height={32} />
          <Skeleton height={320} />
        </VStack>
      </ScreenFrame>
    )
  }
  if (doc.error) {
    const notFound = doc.error instanceof ApiError && doc.error.code === 'document_not_found'
    return (
      <ScreenFrame title="Документ" description={notFound ? 'Документ не найден' : 'Документ не загрузился'} actions={back}>
        {notFound ? (
          <EmptyState
            headingLevel={2}
            icon={<Icon icon={DocumentMagnifyingGlassIcon} size="lg" />}
            title="Документ не найден"
            description="Возможно, его адрес изменился или стенд сбросили. Откройте список материалов."
          />
        ) : (
          <Banner
            status="error"
            title="Не удалось загрузить документ"
            description={doc.error.message}
            endContent={<Button label="Повторить" size="sm" onClick={() => void doc.refetch()} />}
          />
        )}
      </ScreenFrame>
    )
  }

  const document = doc.data
  const computed = sectionAnchors(document.course_id, document.slug, document.markdown)
  const anchors: SectionAnchor[] =
    saved && saved.markdown === document.markdown
      ? saved.anchors.map(anchor => ({
          anchor,
          title: computed.find(section => section.anchor === anchor)?.title ?? null,
        }))
      : computed

  const reading = (
    <VStack gap={3}>
      {saved && mode === 'read' && (
        <HStack role="status">
          <Text color="secondary">Сохранено</Text>
        </HStack>
      )}
      <Sheet>
        <Markdown headingLevelStart={2} contentWidth="100%">
          {document.markdown}
        </Markdown>
      </Sheet>
    </VStack>
  )

  const main =
    mode === 'edit' ? (
      <DocumentEditor
        document={document}
        onSaved={(anchorList, markdown) => {
          setSaved({ markdown, anchors: anchorList })
          setMode('read')
        }}
        onClose={() => setMode('read')}
      />
    ) : (
      reading
    )

  return (
    <ScreenFrame
      title={document.title}
      description={`${courseTitle(me.data?.courses ?? [], document.course_id)}, ${documentKindLabel(document.kind).toLowerCase()}`}
      actions={
        <HStack gap={2} wrap="wrap">
          {mode === 'read' && <Button label="Изменить" variant="secondary" onClick={() => setMode('edit')} />}
          {back}
        </HStack>
      }
      contentWidth={1200}>
      {isNarrow ? (
        <VStack gap={8}>
          {main}
          <Anchors anchors={anchors} selected={selected} />
        </VStack>
      ) : (
        <HStack gap={8} vAlign="start">
          <StackItem size="fill">{main}</StackItem>
          <StackItem>
            <VStack width={300}>
              <Anchors anchors={anchors} selected={selected} />
            </VStack>
          </StackItem>
        </HStack>
      )}
    </ScreenFrame>
  )
}

export function MaterialsPage() {
  const { course, slug } = useParams()
  return course && slug ? <DocumentPage key={`${course}/${slug}`} courseId={course} slug={slug} /> : <DocumentList />
}
