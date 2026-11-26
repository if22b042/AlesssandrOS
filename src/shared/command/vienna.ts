/** Owner: B8b. Small Europe/Vienna calendar helpers for the command bar (pure; `now` is always passed in). */

const TIME_ZONE = 'Europe/Vienna'
const DAY_MS = 86_400_000

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export interface ViennaNow {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM */
  time: string
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  weekday: number
  ms: number
}

export function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

function parts(ms: number): { year: number; month: number; day: number; hour: number; minute: number; offsetMinutes: number } {
  const seconds = Math.floor(ms / 1000) * 1000
  const get = (list: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number =>
    Number(list.find((p) => p.type === type)?.value ?? 0)
  const list = clock.formatToParts(new Date(seconds))
  const year = get(list, 'year')
  const month = get(list, 'month')
  const day = get(list, 'day')
  const hour = get(list, 'hour') % 24
  const minute = get(list, 'minute')
  const second = get(list, 'second')
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  return { year, month, day, hour, minute, offsetMinutes: (asUtc - seconds) / 60_000 }
}

export function weekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** True for a real calendar date. */
export function isRealDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

export function viennaNow(now: string | Date): ViennaNow {
  const ms = typeof now === 'string' ? Date.parse(now) : now.getTime()
  if (Number.isNaN(ms)) throw new Error(`invalid now: ${String(now)}`)
  const p = parts(ms)
  const date = `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`
  return { date, time: `${pad(p.hour)}:${pad(p.minute)}`, weekday: weekdayOf(date), ms }
}

/** Vienna wall-clock date + time (YYYY-MM-DD, HH:MM) of an instant. */
export function viennaWallClock(ms: number): { date: string; time: string } {
  const p = parts(ms)
  return { date: `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` }
}

/** Instant of a Vienna wall-clock time (iterates so the offset is right either side of DST). */
export function viennaInstant(date: string, time: string): number {
  const target = Date.parse(`${date}T${time}:00Z`)
  let ms = target
  for (let i = 0; i < 4; i++) ms = target - parts(ms).offsetMinutes * 60_000
  return ms
}

/** ISO 8601 with the Vienna offset for a Vienna wall-clock date and time. */
export function viennaIso(date: string, time: string): string {
  const ms = viennaInstant(date, time)
  const p = parts(ms)
  const offset = Math.abs(p.offsetMinutes)
  const sign = p.offsetMinutes < 0 ? '-' : '+'
  return `${date}T${time}:00${sign}${pad(Math.floor(offset / 60))}:${pad(offset % 60)}`
}
