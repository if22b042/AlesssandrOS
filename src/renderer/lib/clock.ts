/** Time helpers for Home. All wall-clock values are Europe/Vienna (SPECIFICATION time rules). Pure: no DOM. */
const TIME_ZONE = 'Europe/Vienna'

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const dateFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

export interface WallClock {
  /** YYYY-MM-DD */
  date: string
  hour: number
  minute: number
}

export function wallClock(ms: number): WallClock {
  const parts = partsFmt.formatToParts(new Date(ms))
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '0'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
  }
}

export function minutesOfDay(ms: number): number {
  const c = wallClock(ms)
  return c.hour * 60 + c.minute
}

/** Buongiorno before 12:00, Buonasera before 22:00, Buonanotte after. */
export function greeting(hour: number): string {
  if (hour < 12) return 'Buongiorno'
  return hour < 22 ? 'Buonasera' : 'Buonanotte'
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatClock(ms: number): string {
  const c = wallClock(ms)
  return `${pad2(c.hour)}:${pad2(c.minute)}`
}

export function formatMinutes(total: number): string {
  const m = Math.round(total)
  return `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`
}

export function formatDate(ms: number): string {
  return dateFmt.format(new Date(ms))
}

/** "2 h 5 min", "3 d 4 h", "12 min" from a `countdown()` result. */
export function describeCountdown(c: { days: number; hours: number; minutes: number }): string {
  if (c.days > 0) return `${c.days} d ${c.hours} h`
  if (c.hours > 0) return `${c.hours} h ${c.minutes} min`
  return `${c.minutes} min`
}
