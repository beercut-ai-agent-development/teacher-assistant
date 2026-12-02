// How a criterion of a review shows its points.
import type { ReviewCriterion } from '../../api/types'

/** What a criterion with no points from the server means: the teacher decides. */
export const NEEDS_TEACHER = 'нужна проверка преподавателя'

export function criterionPoints(criterion: ReviewCriterion): string {
  return criterion.points === null ? NEEDS_TEACHER : `${criterion.points} из ${criterion.maximum}`
}
