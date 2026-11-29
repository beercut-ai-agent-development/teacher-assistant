import { describe, expect, it } from 'vitest'
import { draftKindLabel, toolStatusLabel } from './labels'

describe('toolStatusLabel', () => {
  it('agrees with the tool’s name', () => {
    expect(toolStatusLabel('confirm_publication', 'invalid')).toBe('отклонена')
    expect(toolStatusLabel('save_draft', 'invalid')).toBe('отклонён')
    expect(toolStatusLabel('search_course', 'invalid')).toBe('отклонены')
    expect(toolStatusLabel('get_schedule', 'invalid')).toBe('отклонено')
    expect(toolStatusLabel('save_draft', 'ok')).toBe('сохранён')
    expect(toolStatusLabel('search_course', 'ok')).toBe('найдены')
    expect(toolStatusLabel('review_submission', 'ok')).toBe('выполнена')
  })

  it('says «нужна модель» for an edit the offline stand-in could not understand', () => {
    expect(toolStatusLabel('update_draft', 'refused', 'needs_model')).toBe('нужна модель')
    expect(toolStatusLabel('update_draft', 'refused')).toBe('отклонена')
  })

  it('keeps words that are not said of the tool, and shows an unknown status by its code', () => {
    expect(toolStatusLabel('search_course', 'empty')).toBe('пусто')
    expect(toolStatusLabel('search_course', 'needs_clarification')).toBe('нужно уточнение')
    expect(toolStatusLabel('get_schedule', 'unavailable')).toBe('источник недоступен')
    expect(toolStatusLabel('get_schedule', 'weird')).toBe('weird')
  })
})

describe('draftKindLabel', () => {
  it('names the kinds in Russian and an unknown kind of a reply as a draft, never blank', () => {
    expect(draftKindLabel('lesson_plan')).toBe('План занятия')
    expect(draftKindLabel('assignment')).toBe('Задание')
    expect(draftKindLabel('quiz')).toBe('Черновик')
  })
})
