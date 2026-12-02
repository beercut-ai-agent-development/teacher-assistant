import type { CourseInfo } from '../api/types'

/** The course's title from `GET /api/me`, or its id when the profile does not list it. */
export function courseTitle(courses: readonly CourseInfo[], id: string): string {
  return courses.find(course => course.id === id)?.title ?? id
}
