/** Pure helpers of the ritual screens (no DOM, no I/O). Dates are Vienna YYYY-MM-DD strings. */
import type { Constraint } from '../../shared/types'

const DAY_MS = 86_400_000
const pad = (n: number): string => String(n).padStart(2, '0')

export type RitualView = 'morning' | 'evening' | 'weekly' | 'catch-up'
export const VIEWS: readonly RitualView[] = ['morning', 'evening', 'weekly', 'catch-up']

/** `#alessandro/evening` -> `evening`; undefined when there is no (known) sub route. */
export function viewFromHash(hash: string): RitualView | undefined {
  const part = hash.replace(/^#\/?/, '').split(/[/?]/)[1]?.toLowerCase()
  return VIEWS.find((v) => v === part)
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** Monday of the week containing `date`. */
export function weekStartOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return shiftDate(date, -((weekday + 6) % 7))
}

/** ISO weekday 1 (Monday) to 7 (Sunday). */
export function isoWeekday(date: string): number {
  return ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1
}

/** "3:20" for a count of minutes; pair it with the unit "h". */
export function figure(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  return `${Math.floor(m / 60)}:${pad(m % 60)}`
}

/** "3 h 20 min" / "45 min". */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  return m >= 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)} min` : `${m} min`
}

export function clockText(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
}

/** 0..1, safe for a zero plan. */
export function ratio(done: number, planned: number): number {
  return planned > 0 ? Math.min(1, Math.max(0, done / planned)) : 0
}

export const STATUS_LABEL = { done: 'Done', partly: 'Partly', missed: 'Missed', skipped: 'Skipped', later: 'Later' } as const

export interface SleepWindow {
  startMin: number
  endMin: number
}

const toMin = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/** The sleep window that starts on `date` (it ends the next morning), if any. */
export function sleepStartingOn(constraints: Constraint[], date: string): SleepWindow | undefined {
  const c = constraints.find((x) => x.kind === 'sleep' && x.weekdays.includes(isoWeekday(date)))
  return c ? { startMin: toMin(c.startTime), endMin: toMin(c.endTime) } : undefined
}

export interface Alarm {
  /** Minutes since midnight, wrapped to one day. */
  minutes: number
  text: string
  /** True when the alarm falls before the sleep window ends. */
  cutsSleep: boolean
  /** Sleep left between the window start and the alarm, when a window is known. */
  sleepMinutes?: number
}

/** FR-AL-13: wake time = first block minus `leadMin` (default 60), checked against the sleep window. */
export function alarmTime(firstStartMin: number, sleep?: SleepWindow, leadMin = 60): Alarm {
  const minutes = ((firstStartMin - leadMin) % 1440 + 1440) % 1440
  const alarm: Alarm = { minutes, text: clockText(minutes), cutsSleep: false }
  if (sleep) {
    // Work in minutes after the window's start; the window may wrap midnight.
    const length = ((sleep.endMin - sleep.startMin) % 1440 + 1440) % 1440 || 1440
    const slept = ((minutes - sleep.startMin) % 1440 + 1440) % 1440
    alarm.cutsSleep = slept < length
    alarm.sleepMinutes = slept
  }
  return alarm
}
