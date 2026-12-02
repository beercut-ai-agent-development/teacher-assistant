// One course document: the reading view (Markdown on a sheet), its section anchors, and the
// editor of its Markdown. A link to `#section` scrolls to that section and marks it with the
// highlighter; leaving the editor with unsaved changes asks first.
import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { List, ListItem } from '@astryxdesign/core/List'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { useAnnounce } from '@astryxdesign/core/hooks'
import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { ApiError } from '../../api/client'
import { useMaterial, useMe, usePutMaterial } from '../../api/queries'
import type { DocumentContent } from '../../api/types'
import { ScreenFrame } from '../../app/ScreenFrame'
import { courseTitle } from '../../app/courses'
import { documentKindLabel } from '../../app/labels'
import { Sheet } from '../../components/Sheet'
import { useUnsavedChanges, type EditState } from '../../components/useUnsavedChanges'
import { NARROW_QUERY, useMediaPreference } from '../../motion/useMediaPreference'
import { sectionAnchors, sectionFromHash, type SectionAnchor } from './anchors'

/** The DOM id of a section heading in the reading view. */
const sectionId = (slug: string) => `section-${slug}`

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return Children.toArray(node).map(nodeText).join('')
}

function Anchors({ anchors, selected, headingLevel }: { anchors: SectionAnchor[]; selected: string | null; headingLevel: 2 }) {
  return (
    <VStack gap={2}>
      <Heading level={headingLevel}>Разделы</Heading>
      <Text type="supporting" color="secondary">
        На раздел ссылается источник в ответе помощника: [1] открывает раздел с этим адресом.
      </Text>
      <List density="compact" edge="flush" hasDividers>
        {anchors.map(section => (
          <ListItem
            key={section.anchor}
            label={section.title ?? 'Вступление'}
            href={`#${section.anchor.split('#')[1]}`}
            isSelected={section.anchor.split('#')[1] === selected}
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
  // What was saved, held for one commit: the editor first renders the save as landed, so a route
  // change that waited for it goes on, and only then reports it (`onSaved` closes the editor).
  const [saved, setSaved] = useState<{ anchors: string[]; markdown: string } | null>(null)
  const editState: EditState = saved ? 'clean' : put.isPending ? 'saving' : markdown !== document.markdown ? 'dirty' : 'clean'
  const { guard, dialog } = useUnsavedChanges(editState)
  const latestOnSaved = useRef(onSaved)
  useEffect(() => {
    latestOnSaved.current = onSaved
  })
  useEffect(() => {
    if (saved) latestOnSaved.current(saved.anchors, saved.markdown)
  }, [saved])

  const save = () => {
    if (markdown === document.markdown) {
      onClose()
      return
    }
    setError(null)
    put.mutate(
      { courseId: document.course_id, slug: document.slug, body: { markdown } },
      { onSuccess: response => setSaved({ anchors: response.anchors, markdown }), onError: e => setError(e.message) },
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
        <Button label="Отменить правку" isDisabled={put.isPending} onClick={() => guard(onClose)} />
      </HStack>
      {dialog}
    </VStack>
  )
}

export function DocumentPage({ courseId, slug }: { courseId: string; slug: string }) {
  const location = useLocation()
  const doc = useMaterial(courseId, slug)
  const me = useMe()
  const isNarrow = useMediaPreference(NARROW_QUERY)
  const announce = useAnnounce()
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  // The server's anchors for the text it saved last; shown instead of the computed ones.
  const [saved, setSaved] = useState<{ markdown: string; anchors: string[] } | null>(null)
  const selected = sectionFromHash(location.hash)
  const markdown = doc.data?.markdown

  // A link to a section scrolls to it once the text is on screen.
  useEffect(() => {
    if (!selected || mode !== 'read' || markdown === undefined) return
    const target = selected === 'intro' ? null : window.document.getElementById(sectionId(selected))
    target?.scrollIntoView({ block: 'start' })
  }, [selected, mode, markdown])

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
  // Heading text → its section slugs. Rendering may run twice (StrictMode), so nothing here counts
  // renders: a heading takes the section the link points to when its title has it, else the first.
  const slugsByTitle = new Map<string, string[]>()
  for (const section of anchors) {
    if (section.title === null) continue
    const slugs = slugsByTitle.get(section.title) ?? []
    slugs.push(section.anchor.split('#')[1])
    slugsByTitle.set(section.title, slugs)
  }

  const SectionHeading = ({ level, children }: { level: 1 | 2 | 3 | 4 | 5 | 6; children: ReactNode }) => {
    const slugs = level > 2 ? (slugsByTitle.get(nodeText(children).trim()) ?? []) : []
    const slug = selected && slugs.includes(selected) ? selected : slugs[0]
    const heading = (
      <Heading level={level} id={slug ? sectionId(slug) : undefined}>
        {children}
      </Heading>
    )
    // The section a link points to is marked with the highlighter (the theme's yellow card).
    return slug && slug === selected ? (
      <Card variant="yellow" padding={2} data-highlighted="">
        {heading}
      </Card>
    ) : (
      heading
    )
  }

  const reading = (
    <VStack gap={3}>
      {saved && mode === 'read' && <Text color="secondary">Сохранено</Text>}
      <Sheet>
        <Markdown headingLevelStart={2} contentWidth="100%" components={{ heading: SectionHeading }}>
          {document.markdown}
        </Markdown>
      </Sheet>
    </VStack>
  )

  const main =
    mode === 'edit' ? (
      <DocumentEditor
        document={document}
        onSaved={(anchorList, text) => {
          setSaved({ markdown: text, anchors: anchorList })
          setMode('read')
          announce('Сохранено', 'polite')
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
          <Anchors anchors={anchors} selected={selected} headingLevel={2} />
        </VStack>
      ) : (
        <HStack gap={8} vAlign="start">
          <StackItem size="fill">{main}</StackItem>
          <StackItem>
            <VStack width={300}>
              <Anchors anchors={anchors} selected={selected} headingLevel={2} />
            </VStack>
          </StackItem>
        </HStack>
      )}
    </ScreenFrame>
  )
}
