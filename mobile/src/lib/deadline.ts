// The deadline field of the draft editor: typed as «06.12.2026 18:00» in the stand's time and
// written back as ISO with the stand's offset. No date picker: the field says the format.
import { wallClock } from './format'

const pad = (n: number) => String(n).padStart(2, '0')

/** «06.12.2026 18:00» for an ISO deadline, in the wall-clock time written in it. */
export function toDeadlineField(iso: string | null): string {
  if (!iso) return ''
  const t = wallClock(iso)
  return t ? `${pad(t.day)}.${pad(t.month)}.${t.year} ${pad(t.hour)}:${pad(t.minute)}` : ''
}

export type DeadlineParse = { ok: true; iso: string | null } | { ok: false; message: string }

export const DEADLINE_FORMAT_MESSAGE = 'Введите срок как 06.12.2026 18:00 или очистите поле.'

/** An empty field clears the deadline; otherwise «ДД.ММ.ГГГГ ЧЧ:ММ» in the stand's time. */
export function fromDeadlineField(text: string, offset: string): DeadlineParse {
  const value = text.trim()
  if (!value) return { ok: true, iso: null }
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,]+(\d{1,2})[:.](\d{2}))?$/.exec(value)
  if (!match) return { ok: false, message: DEADLINE_FORMAT_MESSAGE }
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const hour = match[4] === undefined ? 23 : Number(match[4])
  const minute = match[5] === undefined ? 59 : Number(match[5])
  const probe = new Date(Date.UTC(year, month - 1, day))
  const isDate = probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
  if (!isDate || hour > 23 || minute > 59) return { ok: false, message: DEADLINE_FORMAT_MESSAGE }
  return { ok: true, iso: `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00${offset}` }
}
