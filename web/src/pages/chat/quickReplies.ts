// Quick replies under a reply: the two questions the server asks in fixed words, answered with one
// click. A button sends exactly its own text as the teacher's next message. When the reply is not
// clearly one of these questions, there are no buttons.
import type { CourseInfo, TraceStep } from '../../api/types'

export interface QuickReply {
  /** The button's text and the message it sends. */
  text: string
}

/** The opening and the question of the server's format-conflict reply, word for word. */
export const FORMAT_CONFLICT_OPENING = 'В материалах курса два разных требования к формату сдачи:'
export const FORMAT_CONFLICT_QUESTION = 'Какое считать действующим? Ответьте «первое» или «второе», и я продолжу.'

/** The search step's code when the request fits several courses. */
export const COURSE_AMBIGUOUS = 'course_ambiguous'

function isFormatConflict(text: string): boolean {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const opening = lines.indexOf(FORMAT_CONFLICT_OPENING)
  if (opening === -1) return false
  // The two requirements follow the opening as «[1] …» and «[2] …», then the question.
  return (
    lines[opening + 1]?.startsWith('[1] ') === true &&
    lines[opening + 2]?.startsWith('[2] ') === true &&
    lines[opening + 3] === FORMAT_CONFLICT_QUESTION
  )
}

/** Courses of the teacher whose title the reply names in quotes, in the teacher's order. */
function namedCourses(text: string, courses: readonly CourseInfo[]): CourseInfo[] {
  return courses.filter(course => text.includes(`«${course.title}»`))
}

export interface ReplyForQuickReplies {
  text: string
  /** Absent for a stored message: the history keeps the text only. */
  trace?: readonly TraceStep[]
}

export function quickReplies(reply: ReplyForQuickReplies, courses: readonly CourseInfo[]): QuickReply[] {
  if (isFormatConflict(reply.text)) return [{ text: 'Первое' }, { text: 'Второе' }]
  const asksForCourse = reply.trace?.some(
    step => step.status === 'needs_clarification' && step.detail_code === COURSE_AMBIGUOUS,
  )
  if (asksForCourse) {
    const named = namedCourses(reply.text, courses)
    // One course or none named: not clearly a choice the buttons can offer.
    if (named.length >= 2) return named.map(course => ({ text: course.title }))
  }
  return []
}
