// Dates arrive as ISO 8601 strings with the stand's own UTC offset (Asia/Yakutsk, +09:00).
// They are shown in that wall-clock time, whatever the time zone of the browser.

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
]
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота']
const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

export interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
}

/** The wall-clock parts written in an ISO string, without converting the time zone. */
export function wallClock(iso: string): WallClock | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return { year, month, day, hour, minute, weekday }
}

const pad = (n: number) => String(n).padStart(2, '0')

export function formatTime(iso: string): string {
  const t = wallClock(iso)
  return t ? `${pad(t.hour)}:${pad(t.minute)}` : iso
}

/** «2 декабря» */
export function formatDay(iso: string): string {
  const t = wallClock(iso)
  return t ? `${t.day} ${MONTHS[t.month - 1]}` : iso
}

/** «ср, 2 декабря» */
export function formatDayShort(iso: string): string {
  const t = wallClock(iso)
  return t ? `${WEEKDAYS_SHORT[t.weekday]}, ${t.day} ${MONTHS[t.month - 1]}` : iso
}

/** «среда, 2 декабря, 08:00» */
export function formatStandTime(iso: string): string {
  const t = wallClock(iso)
  return t ? `${WEEKDAYS[t.weekday]}, ${t.day} ${MONTHS[t.month - 1]}, ${pad(t.hour)}:${pad(t.minute)}` : iso
}

/** Russian plural: plural(3, ['занятие', 'занятия', 'занятий']) → «занятия». */
export function plural(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

/** «2 декабря, 08:00» */
export function formatDayTime(iso: string): string {
  const t = wallClock(iso)
  return t ? `${t.day} ${MONTHS[t.month - 1]}, ${pad(t.hour)}:${pad(t.minute)}` : iso
}

/** «2 дек. 2026, 08:00:15»-like stamp for logs: date and time with seconds, stand wall clock. */
export function formatLogTime(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):?(\d{2})?/.exec(iso)
  if (!match) return iso
  const [, year, month, day, hour, minute, second = '00'] = match
  return `${day}.${month}.${year} ${hour}:${minute}:${second}`
}

/** The UTC offset written in an ISO string («+09:00»), or null when it has none. */
export function isoOffset(iso: string): string | null {
  const match = /([+-]\d{2}:\d{2}|Z)$/.exec(iso)
  if (!match) return null
  return match[1] === 'Z' ? '+00:00' : match[1]
}

/**
 * The value of a date-and-time field («YYYY-MM-DDTHH:MM») for an ISO deadline, in the wall-clock
 * time written in the string (the stand's), never converted to the browser's time zone.
 */
export function toDateTimeField(iso: string | null): string | undefined {
  if (!iso) return undefined
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(iso)
  return match ? match[1] : undefined
}

/** The ISO deadline for a field value, in the same wall-clock time with the stand's offset. */
export function fromDateTimeField(value: string, offset: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?/.exec(value)
  const base = match ? match[1] : value
  return `${base}:${match?.[2]?.slice(1) ?? '00'}${offset}`
}

/** «117 байт», «22,3 КБ» */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} ${plural(size, ['байт', 'байта', 'байт'])}`
  const kib = size / 1024
  if (kib < 1024) return `${kib.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} КБ`
  return `${(kib / 1024).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ`
}

/** Digits grouped as Russian text does: «977 000». */
export function formatNumber(value: number): string {
  return value.toLocaleString('ru-RU')
}
