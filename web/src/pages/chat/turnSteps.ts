// How the line of the turn shows a step's status (the `status` of a trace step, which is the
// tool result's status on the server): a tick, a dash for «пусто», a question mark for a
// clarification, a cross for a refusal or a failure.
import type { ComponentType, SVGProps } from 'react'
import { CheckCircleIcon, MinusCircleIcon, QuestionMarkCircleIcon, XCircleIcon } from '@heroicons/react/24/solid'

import { toolStatusLabel } from '../../app/labels'

export type StepTone = 'success' | 'secondary' | 'warning' | 'error'

export interface StepLook {
  /** Russian status, shown under the tool's name, agreeing with it. */
  label: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  tone: StepTone
}

const MARKS: Record<string, Pick<StepLook, 'icon' | 'tone'>> = {
  ok: { icon: CheckCircleIcon, tone: 'success' },
  empty: { icon: MinusCircleIcon, tone: 'secondary' },
  needs_clarification: { icon: QuestionMarkCircleIcon, tone: 'warning' },
}

/** A refusal, a failure and a status the client does not know take a cross: never success. */
export function stepLook(tool: string, status: string, detailCode?: string | null): StepLook {
  const mark = MARKS[status] ?? { icon: XCircleIcon, tone: 'error' as const }
  return { ...mark, label: toolStatusLabel(tool, status, detailCode) }
}
