// The two demo teachers of the stand (app/demo/data/base.json) and their rights, shown on the
// sign-in cards before any request is made. The server is the authority after sign-in.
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
