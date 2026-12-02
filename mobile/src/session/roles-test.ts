// The sign-in cards repeat facts of the demo set; this keeps them from drifting away from it.
import base from '../../../app/demo/data/base.json'

import { DEMO_ROLES } from './roles'

interface Base {
  teachers: { id: string; name: string }[]
  courses: { id: string; title: string }[]
  course_groups: { course_id: string; group_id: string }[]
  teacher_courses: { teacher_id: string; course_id: string; can_publish: boolean }[]
}

const data = base as unknown as Base

describe('demo roles', () => {
  it('match the teachers, courses, groups and rights of app/demo/data/base.json', () => {
    expect(DEMO_ROLES.map(role => role.id).sort()).toEqual(data.teachers.map(t => t.id).sort())
    for (const role of DEMO_ROLES) {
      const grants = data.teacher_courses.filter(g => g.teacher_id === role.id)
      const expected = grants.map(grant => {
        const title = data.courses.find(c => c.id === grant.course_id)?.title
        const groups = data.course_groups.filter(g => g.course_id === grant.course_id).map(g => g.group_id)
        return `«${title}», ${groups.length > 1 ? 'группы' : 'группа'} ${groups.join(', ')}`
      })
      expect([...role.courses].sort()).toEqual(expected.sort())
      expect(role.canPublish).toBe(grants.some(g => g.can_publish))
    }
  })
})
