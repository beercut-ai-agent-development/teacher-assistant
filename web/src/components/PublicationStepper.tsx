// The four steps of a publication, the same wherever a draft goes to the journal (the draft sheet,
// the preview card, the conversation): «Черновик», «Предпросмотр», «Подтверждение», «Опубликовано».
// Astryx's own Stepper; the step change is its own transition.
import { Step, Stepper } from '@astryxdesign/core/Stepper'

/**
 * Where a publication stands. `published` is used only after the server returned the record;
 * `stale`, `forbidden` and `failed` stop at confirmation, `cancelled` stops at the preview.
 */
export type PublicationStage =
  | 'draft'
  | 'preview'
  | 'confirmation'
  | 'published'
  | 'stale'
  | 'forbidden'
  | 'cancelled'
  | 'failed'

const ACTIVE: Record<PublicationStage, number> = {
  draft: 0,
  preview: 1,
  confirmation: 2,
  // Past the last step: all four are complete.
  published: 4,
  stale: 2,
  forbidden: 2,
  cancelled: 2,
  failed: 2,
}

const STOP: Partial<Record<PublicationStage, { status: 'error' | 'warning'; description: string }>> = {
  stale: { status: 'error', description: 'Версия устарела' },
  forbidden: { status: 'error', description: 'Нет права' },
  failed: { status: 'error', description: 'Не выполнено' },
  cancelled: { status: 'warning', description: 'Отменено' },
}

export interface PublicationStepperProps {
  stage: PublicationStage
  /** Tighter steps for a side panel about 420 px wide. */
  isCompact?: boolean
}

export function PublicationStepper({ stage, isCompact = false }: PublicationStepperProps) {
  const stop = STOP[stage]
  return (
    <Stepper
      activeStep={ACTIVE[stage]}
      label="Шаги публикации"
      density={isCompact ? 'compact' : 'balanced'}
      horizontalOptions={{ minimumStepWidth: isCompact ? 84 : 112, collapsedVariant: 'withLabel' }}>
      <Step step={0} label="Черновик" />
      <Step step={1} label="Предпросмотр" />
      <Step step={2} label="Подтверждение" status={stop?.status} description={stop?.description} />
      <Step step={3} label="Опубликовано" status={stage === 'published' ? 'success' : undefined} />
    </Stepper>
  )
}
