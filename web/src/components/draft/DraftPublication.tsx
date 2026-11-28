// The publication part of a draft sheet: the steps and «Подготовить публикацию»; then the
// preview card with the server's answer. After a cancellation the teacher can prepare again.
import { useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Link } from '@astryxdesign/core/Link'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { ApiError } from '../../api/client'
import { usePreparePreview } from '../../api/queries'
import type { Draft, Preview } from '../../api/types'
import { isPublishable } from '../../app/labels'
import { PreviewCard, type PreviewOutcome } from '../PreviewCard'
import { PublicationStepper } from '../PublicationStepper'

const NOT_PUBLISHED: Partial<Record<Draft['kind'], string>> = {
  feedback: 'Отзывы на работы не публикуются: отзыв остаётся у преподавателя.',
  lesson_plan: 'Планы занятий не публикуются: план остаётся у преподавателя.',
}

export interface DraftPublicationProps {
  draft: Draft
  /** From `GET /api/me`; null while the profile is loading. */
  canPublish: boolean | null
  courseTitle: string
  isPanel: boolean
  /** Level of the section heading; the preview's title is one level below. */
  headingLevel: 3 | 4
  onShowCurrent: () => void
}

export function DraftPublication({ draft, canPublish, courseTitle, isPanel, headingLevel, onShowCurrent }: DraftPublicationProps) {
  const prepare = usePreparePreview(draft.id)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [isCancelled, setIsCancelled] = useState(false)

  const prepareControls = (stage: 'draft' | 'none') => {
    const error = prepare.error
    return (
      <VStack gap={3}>
        {stage === 'draft' && <PublicationStepper stage={prepare.isPending ? 'preview' : 'draft'} isCompact={isPanel} />}
        <Text color="secondary">
          Сервер проверит группу и срок и покажет, что увидят студенты. До подтверждения ничего не публикуется.
        </Text>
        {error && (
          <Banner
            status="error"
            title="Предпросмотр не подготовлен"
            description={error.message}
            endContent={
              error instanceof ApiError && error.code === 'already_published' ? (
                <Link href="/publications">Открыть журнал публикаций</Link>
              ) : undefined
            }
          />
        )}
        <HStack>
          <Button
            label="Подготовить публикацию"
            variant="primary"
            isLoading={prepare.isPending}
            onClick={() =>
              prepare.mutate(undefined, {
                onSuccess: next => {
                  setIsCancelled(false)
                  setPreview(next)
                },
              })
            }
          />
        </HStack>
      </VStack>
    )
  }

  let content
  if (!isPublishable(draft.kind)) {
    content = <Text color="secondary">{NOT_PUBLISHED[draft.kind] ?? 'Этот черновик не публикуется.'}</Text>
  } else if (canPublish === false) {
    content = <Text color="secondary">{`У вашей роли нет права публиковать в курсе «${courseTitle}».`}</Text>
  } else if (preview) {
    content = (
      <VStack gap={4}>
        <PreviewCard
          key={preview.id}
          preview={preview}
          isCompact={isPanel}
          headingLevel={headingLevel === 3 ? 4 : 5}
          onOutcome={(outcome: PreviewOutcome) => setIsCancelled(outcome.kind === 'cancelled')}
          onShowCurrentVersion={() => {
            setPreview(null)
            onShowCurrent()
          }}
        />
        {isCancelled && prepareControls('none')}
      </VStack>
    )
  } else {
    content = prepareControls('draft')
  }

  return (
    <VStack gap={3}>
      <Heading level={3} accessibilityLevel={headingLevel}>
        Публикация
      </Heading>
      {content}
    </VStack>
  )
}
