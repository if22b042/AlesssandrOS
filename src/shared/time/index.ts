/** Owner: B5a. Pure functions; all times Europe/Vienna, week starts Monday. */
import type { Block, Constraint, RecurringTask } from '../types'

export interface Occurrence {
  /** ISO 8601 with offset. */
  start: string
  end: string
}

export interface Countdown {
  totalMinutes: number
  days: number
  hours: number
  minutes: number
  /** True when the target is now or in the past. */
  due: boolean
}

const TIME_ZONE = 'Europe/Vienna'
const DAY_MS = 86_400_000
const MAX_OCCURRENCES = 5_000
const MAX_STEPS = 20_000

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

interface ClockParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  offsetMinutes: number
}

interface CalendarDate {
  year: number
  month: number
  day: number
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

function toSeconds(ms: number): number {
  return Math.floor(ms / 1000) * 1000
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function dateParts(s: string): CalendarDate {
  return { year: Number(s.slice(0, 4)), month: Number(s.slice(5, 7)), day: Number(s.slice(8, 10)) }
}

function parseMs(iso: string): number {
  return toSeconds(Date.parse(iso))
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  const value = parts.find((p) => p.type === type)?.value
  if (value === undefined) throw new Error(`missing date part: ${type}`)
  return Number(value)
}

/** Vienna wall-clock parts and UTC offset for an instant. */
function clockParts(ms: number): ClockParts {
  const seconds = toSeconds(ms)
  const parts = clock.formatToParts(new Date(seconds))
  const year = part(parts, 'year')
  const month = part(parts, 'month')
  const day = part(parts, 'day')
  const hour = part(parts, 'hour') % 24
  const minute = part(parts, 'minute')
  const second = part(parts, 'second')
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  return { year, month, day, hour, minute, second, offsetMinutes: (asUtc - seconds) / 60_000 }
}

function utcDate(ms: number): CalendarDate {
  const date = new Date(ms)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

function localDate(ms: number): string {
  const p = clockParts(ms)
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}`
}

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
function weekday(date: CalendarDate): number {
  const day = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
  return day === 0 ? 7 : day
}

/** Instant of a Vienna wall-clock time; iterating resolves the offset either side of DST. */
function zonedTime(date: CalendarDate, hour: number, minute: number, second: number): number {
  const target = Date.UTC(date.year, date.month - 1, date.day, hour, minute, second)
  let ms = target
  for (let i = 0; i < 4; i++) ms = target - clockParts(ms).offsetMinutes * 60_000
  return ms
}

function clockTime(hhmm: string): { hour: number; minute: number } {
  return { hour: Number(hhmm.slice(0, 2)), minute: Number(hhmm.slice(3, 5)) }
}

function formatVienna(ms: number): string {
  const p = clockParts(ms)
  const offset = Math.abs(p.offsetMinutes)
  const sign = p.offsetMinutes < 0 ? '-' : '+'
  return (
    `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}` +
    `T${pad(p.hour, 2)}:${pad(p.minute, 2)}:${pad(p.second, 2)}` +
    `${sign}${pad(Math.floor(offset / 60), 2)}:${pad(offset % 60, 2)}`
  )
}

function occurrenceAt(ms: number, durationMs: number): Occurrence {
  return { start: formatVienna(ms), end: formatVienna(ms + durationMs) }
}

/** Occurrences of a recurring block that start within [from, to]; honours until/count/exceptions. */
export function expandRecurrence(block: Block, from: string, to: string): Occurrence[] {
  const firstMs = parseMs(block.start)
  // Date-only bounds mean Vienna local days: `from` at 00:00, `to` through 23:59:59.
  const fromMs = DATE_ONLY.test(from) ? zonedTime(dateParts(from), 0, 0, 0) : parseMs(from)
  const toMs = DATE_ONLY.test(to) ? zonedTime(dateParts(to), 23, 59, 59) : parseMs(to)
  const durationMs = parseMs(block.end) - firstMs
  const rule = block.recurrence

  if (!rule) {
    return firstMs >= fromMs && firstMs <= toMs ? [occurrenceAt(firstMs, durationMs)] : []
  }

  const first = clockParts(firstMs)
  const exceptions = new Set(rule.exceptions)
  const results: Occurrence[] = []
  let generated = 0

  /** Returns false when generation must stop; exceptions count but produce no occurrence. */
  const take = (ms: number): boolean => {
    generated++
    if (rule.count !== undefined && generated > rule.count) return false
    const date = localDate(ms)
    if (rule.until !== undefined && date > rule.until) return false
    if (!exceptions.has(date) && ms >= fromMs && ms <= toMs) {
      results.push(occurrenceAt(ms, durationMs))
      if (results.length >= MAX_OCCURRENCES) return false
    }
    return true
  }

  if (rule.freq !== 'weekly') {
    // `daily` and `interval` both mean every `interval` days from the first start.
    // Skip ahead to just before `from` (one occurrence per step, so `generated` stays exact for `count`).
    const startStep = Math.max(0, Math.floor((fromMs - firstMs) / DAY_MS / rule.interval) - 1)
    generated = startStep
    for (let step = startStep; step < startStep + MAX_STEPS; step++) {
      const day = utcDate(Date.UTC(first.year, first.month - 1, first.day + step * rule.interval))
      const ms = zonedTime(day, first.hour, first.minute, first.second)
      if (ms > toMs || !take(ms)) break
    }
  } else {
    const firstDate: CalendarDate = { year: first.year, month: first.month, day: first.day }
    const firstWeekday = weekday(firstDate)
    const weekdays = [...(rule.byWeekday ?? [firstWeekday])].sort((a, b) => a - b)
    const monday = Date.UTC(first.year, first.month - 1, first.day - (firstWeekday - 1))
    let stop = false
    // Skip whole weeks before `from`; days of week 0 before the first start are never generated.
    const startWeek = Math.max(0, Math.floor((fromMs - monday) / (7 * DAY_MS * rule.interval)) - 1)
    if (startWeek > 0) {
      const beforeFirst = weekdays.filter(
        (w) => zonedTime(utcDate(monday + (w - 1) * DAY_MS), first.hour, first.minute, first.second) < firstMs,
      ).length
      generated = startWeek * weekdays.length - beforeFirst
    }
    for (let week = startWeek; week < startWeek + MAX_STEPS && !stop; week++) {
      for (const w of weekdays) {
        const day = utcDate(monday + (week * rule.interval * 7 + (w - 1)) * DAY_MS)
        const ms = zonedTime(day, first.hour, first.minute, first.second)
        if (ms < firstMs) continue
        if (ms > toMs || !take(ms)) {
          stop = true
          break
        }
      }
    }
  }

  return results.sort((a, b) => parseMs(a.start) - parseMs(b.start))
}

/** ISO 8601 week number and week-year of a date (YYYY-MM-DD or ISO date-time). */
export function isoWeek(date: string): { year: number; week: number } {
  const p = clockParts(parseMs(date))
  const day = weekday(p)
  const thursday = Date.UTC(p.year, p.month - 1, p.day) + (4 - day) * DAY_MS
  const isoYear = new Date(thursday).getUTCFullYear()
  const jan1 = Date.UTC(isoYear, 0, 1)
  const jan1Weekday = weekday(utcDate(jan1))
  const daysToFirstMonday = jan1Weekday <= 4 ? 1 - jan1Weekday : 8 - jan1Weekday
  const firstMonday = jan1 + daysToFirstMonday * DAY_MS
  const week = Math.floor((thursday - firstMonday) / (7 * DAY_MS)) + 1
  return { year: isoYear, week }
}

/**
 * First date on or after `date` (YYYY-MM-DD) whose ISO weekday (1 = Monday) is in `weekdays`.
 * A weekly series must start on one of its weekdays, or its first week shows nothing.
 * Returns `date` unchanged when `weekdays` is empty or already contains its weekday.
 */
export function firstWeeklyDate(date: string, weekdays: readonly number[]): string {
  const start = dateParts(date)
  for (let i = 0; i < 7; i++) {
    const day = utcDate(Date.UTC(start.year, start.month - 1, start.day + i))
    if (weekdays.includes(weekday(day))) return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`
  }
  return date
}

/** True if [start, end) overlaps any of the constraints (FR-ORA-16). */
export function overlapsConstraint(start: string, end: string, constraints: Constraint[]): boolean {
  const from = parseMs(start)
  const to = parseMs(end)
  if (to <= from) return false

  const first = clockParts(from)
  const last = clockParts(to)
  const firstDay = Date.UTC(first.year, first.month - 1, first.day)
  const lastDay = Date.UTC(last.year, last.month - 1, last.day)

  for (const constraint of constraints) {
    const listed = new Set(constraint.weekdays)
    const begins = clockTime(constraint.startTime)
    const ends = clockTime(constraint.endTime)
    const wraps = constraint.endTime <= constraint.startTime
    // A wrapping window may start on the day before the block.
    for (let day = firstDay - 2 * DAY_MS; day <= lastDay + DAY_MS; day += DAY_MS) {
      const date = utcDate(day)
      if (!listed.has(weekday(date))) continue
      const windowStart = zonedTime(date, begins.hour, begins.minute, 0)
      const windowEndDate = wraps ? utcDate(day + DAY_MS) : date
      const windowEnd = zonedTime(windowEndDate, ends.hour, ends.minute, 0)
      if (windowStart < to && windowEnd > from) return true
    }
  }
  return false
}

export function countdown(now: string, target: string): Countdown {
  const from = parseMs(now)
  const to = parseMs(target)
  if (to <= from) return { totalMinutes: 0, days: 0, hours: 0, minutes: 0, due: true }
  const totalMinutes = Math.floor((to - from) / 60_000)
  return {
    totalMinutes,
    days: Math.floor(totalMinutes / 1440),
    hours: Math.floor((totalMinutes % 1440) / 60),
    minutes: totalMinutes % 60,
    due: false,
  }
}

/** Next reset of a recurring task; days/weeks keep wall-clock time, hours are exact elapsed hours. */
export function nextDue(task: RecurringTask): string {
  const last = parseMs(task.lastReset)
  const { unit, n } = task.interval
  if (unit === 'hours') return formatVienna(last + n * 3_600_000)

  const p = clockParts(last)
  const days = unit === 'weeks' ? n * 7 : n
  const date = utcDate(Date.UTC(p.year, p.month - 1, p.day + days))
  return formatVienna(zonedTime(date, p.hour, p.minute, p.second))
}
