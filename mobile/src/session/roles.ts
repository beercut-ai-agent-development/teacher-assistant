// The two demo teachers of the stand and their rights, shown on the sign-in cards before any
// request is made. Source of these facts: `app/demo/data/base.json` (`teachers`, `courses`,
// `course_groups`, `teacher_courses`); `roles-test.ts` compares them with that file, so a change of
// the demo set fails the tests instead of drifting silently. The server is the authority after sign-in.
export interface DemoRole {
  id: string
  title: string
  courses: string[]
  canPublish: boolean
}

export const DEMO_ROLES: DemoRole[] = [
  {
    id: 'teacher-demo',
    title: 'Демо-преподаватель',
    courses: ['«Базы данных», группа ИС-21', '«Анализ данных», группа ПИ-22'],
    canPublish: true,
  },
  {
    id: 'teacher-guest',
    title: 'Гость',
    courses: ['«Анализ данных», группа ПИ-22'],
    canPublish: false,
  },
]
