/** Europe/Vienna calendar helpers for Orazio. Pure: no DOM. Week starts Monday. */
const TIME_ZONE = 'Europe/Vienna'
const DAY_MS = 86_400_000

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

interface Parts {
  date: string
  minutes: number
  seconds: number
  offsetMin: number
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

function parts(ms: number): Parts {
  const floored = Math.floor(ms / 1000) * 1000
  const list = fmt.formatToParts(new Date(floored))
  const get = (type: Intl.DateTimeFormatPartTypes): number => Number(list.find((p) => p.type === type)?.value ?? '0')
  const hour = get('hour') % 24
  const minute = get('minute')
  const second = get('second')
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, minute, second)
  return {
    date: `${pad(get('year'), 4)}-${pad(get('month'))}-${pad(get('day'))}`,
    minutes: hour * 60 + minute,
    seconds: second,
    offsetMin: (asUtc - floored) / 60_000,
  }
}

/** Vienna date (YYYY-MM-DD) of an instant or ISO date-time. */
export function dateOf(value: string | number): string {
  return parts(typeof value === 'number' ? value : Date.parse(value)).date
}

/** Wall-clock minutes since local midnight of an instant or ISO date-time. */
export function minutesOf(value: string | number): number {
  return parts(typeof value === 'number' ? value : Date.parse(value)).minutes
}

function utcMs(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
}

function fromUtc(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

export function addDays(date: string, n: number): string {
  return fromUtc(utcMs(date) + n * DAY_MS)
}

/** Whole calendar days from `a` to `b`. */
export function daysBetween(a: string, b: string): number {
  return Math.round((utcMs(b) - utcMs(a)) / DAY_MS)
}

/** ISO weekday of a date: 1 = Monday ... 7 = Sunday. */
export function weekdayOf(date: string): number {
  const day = new Date(utcMs(date)).getUTCDay()
  return day === 0 ? 7 : day
}

export function weekStart(date: string): string {
  return addDays(date, 1 - weekdayOf(date))
}

export function weekDates(date: string): string[] {
  const monday = weekStart(date)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

export function isValidDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && fromUtc(utcMs(value)) === value
}

/** Instant of a Vienna wall-clock time `minutes` after local midnight of `date` (1440 = next midnight). */
export function instantAt(date: string, minutes: number): number {
  const target = utcMs(date) + minutes * 60_000
  let ms = target
  for (let i = 0; i < 4; i++) ms = target - parts(ms).offsetMin * 60_000
  return ms
}

export function formatIso(ms: number): string {
  const p = parts(ms)
  const abs = Math.abs(p.offsetMin)
  const sign = p.offsetMin < 0 ? '-' : '+'
  return `${p.date}T${pad(Math.floor(p.minutes / 60))}:${pad(p.minutes % 60)}:${pad(p.seconds)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** ISO 8601 date-time with offset for a Vienna wall-clock time. */
export function isoAt(date: string, minutes: number): string {
  return formatIso(instantAt(date, minutes))
}

export function nowIso(ms: number = Date.now()): string {
  return formatIso(ms)
}

/** Length of a Vienna day in minutes: 1380 on the spring DST day, 1500 on the autumn one. */
export function dayLengthMinutes(date: string): number {
  return Math.round((instantAt(addDays(date, 1), 0) - instantAt(date, 0)) / 60_000)
}

export function formatTime(minutes: number): string {
  const m = Math.round(minutes)
  return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`
}

/** HH:MM -> minutes; NaN when malformed. */
export function parseTime(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN
}

/** A typed clock time ("9", "930", "21.15", "9pm", "24:00") -> minutes; NaN when it is not one. */
export function parseClock(value: string): number {
  const m = /^(\d{1,2}?)(?:[:.h]?(\d{2}))?\s*(am|pm)?$/i.exec(value.trim())
  if (!m) return Number.NaN
  let hour = Number(m[1])
  const minute = Number(m[2] ?? 0)
  const suffix = m[3]?.toLowerCase()
  if (suffix) {
    if (hour < 1 || hour > 12) return Number.NaN
    hour = (hour % 12) + (suffix === 'pm' ? 12 : 0)
  }
  if (minute > 59 || hour > 24 || (hour === 24 && minute > 0)) return Number.NaN
  return hour * 60 + minute
}

/** First day of the month, shifted by `n` months. */
export function addMonths(date: string, n: number): string {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7)) - 1 + n
  return fromUtc(Date.UTC(y + Math.floor(m / 12), ((m % 12) + 12) % 12, 1))
}
