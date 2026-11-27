/** Europe/Vienna date arithmetic for plans. Pure: no I/O. Week starts Monday. */
const TIME_ZONE = 'Europe/Vienna'
const DAY_MS = 86_400_000

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const pad = (n: number, width = 2): string => String(n).padStart(width, '0')

interface Parts {
  date: string
  minutes: number
  offsetMin: number
}

function parts(ms: number): Parts {
  const floored = Math.floor(ms / 60_000) * 60_000
  const list = fmt.formatToParts(new Date(floored))
  const get = (type: Intl.DateTimeFormatPartTypes): number => Number(list.find((p) => p.type === type)?.value ?? '0')
  const hour = get('hour') % 24
  const minute = get('minute')
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, minute)
  return {
    date: `${pad(get('year'), 4)}-${pad(get('month'))}-${pad(get('day'))}`,
    minutes: hour * 60 + minute,
    offsetMin: (asUtc - floored) / 60_000,
  }
}

/** Vienna date of an instant (ms). */
export const viennaDate = (ms: number): string => parts(ms).date

/** Vienna wall-clock minutes since midnight of an instant (ms). */
export const viennaMinutes = (ms: number): number => parts(ms).minutes

/** `date` plus `n` calendar days. */
export function addDays(date: string, n: number): string {
  const d = new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
}

/** ISO weekday of a date: 1 = Monday ... 7 = Sunday. */
export function weekdayOf(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay()
  return d === 0 ? 7 : d
}

/** Monday of the week containing `date`. */
export const weekStartOf = (date: string): string => addDays(date, -(weekdayOf(date) - 1))

/** Instant (ms) of a Vienna wall-clock time: `date` plus `minutes` after local midnight. */
export function instantAt(date: string, minutes: number): number {
  const guess = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000
  const first = guess - parts(guess).offsetMin * 60_000
  return guess - parts(first).offsetMin * 60_000
}

/** ISO 8601 with Vienna offset for an instant, minute precision. */
export function formatIso(ms: number): string {
  const p = parts(ms)
  const sign = p.offsetMin < 0 ? '-' : '+'
  const abs = Math.abs(p.offsetMin)
  return `${p.date}T${pad(Math.floor(p.minutes / 60))}:${pad(p.minutes % 60)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** `HH:MM` to minutes after midnight; null when malformed. */
export function parseHm(hhmm: unknown): number | null {
  if (typeof hhmm !== 'string') return null
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** `YYYY-MM-DDTHH:MM[:SS]` read as Vienna wall-clock time -> ISO with offset; null when malformed. */
export function localToIso(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(local)
  if (!m) return null
  const hour = Number(m[2])
  const minute = Number(m[3])
  if (hour > 23 || minute > 59 || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) return null
  return formatIso(instantAt(m[1]!, hour * 60 + minute))
}

export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
