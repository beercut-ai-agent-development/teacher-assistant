import { describe, expect, it } from 'vitest'
import { testProfile } from '../../test/render'
import { FORMAT_CONFLICT_OPENING, FORMAT_CONFLICT_QUESTION, quickReplies } from './quickReplies'

const offlineNote =
  'Модель сейчас недоступна, поэтому ответ собран без неё: факты взяты из расписания и материалов, связный текст — заготовка.'

// The server's text for E3, as the offline stand returns it.
const conflictText = [
  FORMAT_CONFLICT_OPENING,
  '[1] Дополнение к практике 4 — Дополнение к практике 4. Формат сдачи: Сдайте практику 4 одним PDF-файлом practice4.pdf.',
  '[2] Практика 4. Соединения таблиц (JOIN) — Формат сдачи: Один SQL-файл practice4.sql с двумя запросами.',
  FORMAT_CONFLICT_QUESTION,
  '',
  offlineNote,
].join('\n')

const clarificationText = `Запрос подходит к нескольким курсам: «Анализ данных», «Базы данных». Назовите курс, и я продолжу.\n\n${offlineNote}`
const clarificationTrace = [{ tool: 'search_course', status: 'needs_clarification', detail_code: 'course_ambiguous', sources: [] }]

describe('quick replies', () => {
  it('offers «Первое» and «Второе» for the format conflict', () => {
    expect(quickReplies({ text: conflictText, trace: [] }, testProfile.courses)).toEqual([{ text: 'Первое' }, { text: 'Второе' }])
  })

  it('recognises the format conflict in a stored message, which has no trace', () => {
    expect(quickReplies({ text: conflictText }, testProfile.courses)).toHaveLength(2)
  })

  it('offers the named courses of the teacher for a course clarification', () => {
    expect(quickReplies({ text: clarificationText, trace: clarificationTrace }, testProfile.courses)).toEqual([
      { text: 'Анализ данных' },
      { text: 'Базы данных' },
    ])
  })

  it('shows nothing when the conflict is only quoted or its question differs', () => {
    expect(quickReplies({ text: `Вы спросили: «${FORMAT_CONFLICT_OPENING}»`, trace: [] }, testProfile.courses)).toEqual([])
    const changed = conflictText.replace(FORMAT_CONFLICT_QUESTION, 'Какое считать действующим?')
    expect(quickReplies({ text: changed, trace: [] }, testProfile.courses)).toEqual([])
  })

  it('shows nothing for a clarification without the trace step, or naming fewer than two known courses', () => {
    expect(quickReplies({ text: clarificationText }, testProfile.courses)).toEqual([])
    expect(quickReplies({ text: clarificationText, trace: [{ ...clarificationTrace[0], detail_code: 'group_unknown' }] }, testProfile.courses)).toEqual([])
    const oneCourse = 'Запрос подходит к нескольким курсам: «Анализ данных», «Сети». Назовите курс, и я продолжу.'
    expect(quickReplies({ text: oneCourse, trace: clarificationTrace }, testProfile.courses)).toEqual([])
  })

  it('shows nothing for an ordinary answer', () => {
    expect(quickReplies({ text: 'Занятия на сегодня (02.12.2026):', trace: [{ tool: 'get_schedule', status: 'ok', sources: [] }] }, testProfile.courses)).toEqual([])
  })
})
