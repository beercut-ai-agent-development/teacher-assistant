// How the line of the turn shows a step's status (the `status` of a trace step, which is the
// tool result's status on the server): a tick, a dash for «пусто», a question mark for a
// clarification, a cross for a refusal or a failure.
import type { ComponentType, SVGProps } from 'react'
import { CheckCircleIcon, MinusCircleIcon, QuestionMarkCircleIcon, XCircleIcon } from '@heroicons/react/24/solid'

export type StepTone = 'success' | 'secondary' | 'warning' | 'error'

export interface StepLook {
  /** Russian status, shown under the tool's name. */
  label: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  tone: StepTone
}

const LOOKS: Record<string, StepLook> = {
  ok: { label: 'выполнено', icon: CheckCircleIcon, tone: 'success' },
  empty: { label: 'пусто', icon: MinusCircleIcon, tone: 'secondary' },
  needs_clarification: { label: 'нужно уточнение', icon: QuestionMarkCircleIcon, tone: 'warning' },
  unavailable: { label: 'источник недоступен', icon: XCircleIcon, tone: 'error' },
  denied: { label: 'нет доступа', icon: XCircleIcon, tone: 'error' },
  invalid: { label: 'отклонено', icon: XCircleIcon, tone: 'error' },
  error: { label: 'ошибка', icon: XCircleIcon, tone: 'error' },
}

/** A status the client does not know is shown by its code with a cross: never as success. */
export function stepLook(status: string): StepLook {
  return LOOKS[status] ?? { label: status, icon: XCircleIcon, tone: 'error' }
}
