/** Europe/Vienna date arithmetic for the rituals. Pure: no I/O. Week starts Monday. */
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

/** `date` plus `n` calendar days (UTC arithmetic on the date string, DST-free). */
export function addDays(date: string, n: number): string {
  const d = new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** Monday of the week containing `date`. */
export function weekStartOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() // 0 = Sunday
  return addDays(date, -((weekday + 6) % 7))
}

/** ISO 8601 with Vienna offset for an instant, minute precision. */
export function formatIso(ms: number): string {
  const p = parts(ms)
  const sign = p.offsetMin < 0 ? '-' : '+'
  const abs = Math.abs(p.offsetMin)
  return `${p.date}T${pad(Math.floor(p.minutes / 60))}:${pad(p.minutes % 60)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** Instant (ms) of a Vienna wall-clock time: `date` plus `minutes` after local midnight. */
export function instantAt(date: string, minutes: number): number {
  const guess = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000
  const first = guess - parts(guess).offsetMin * 60_000
  return guess - parts(first).offsetMin * 60_000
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

/** "1 h 05 min" / "45 min" for a count of minutes. */
export function hm(minutes: number): string {
  const m = Math.round(minutes)
  return m >= 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)} min` : `${m} min`
}
