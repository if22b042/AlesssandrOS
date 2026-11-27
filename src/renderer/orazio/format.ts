/** Labels for Orazio. Pure: English, Europe/Vienna dates, no invented figures. */
import { isoWeek } from '../../shared/time'
import type { Block, Goal, RecurrenceRule } from '../../shared/types'
import { addDays, formatTime, minutesOf, weekDates } from './dates'
import type { OrazioRoute } from './route'

const longDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
const dayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const weekdayShort = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' })
const weekdayLong = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long' })
const monthLong = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long' })
const monthShort = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short' })

function at(date: string): Date {
  return new Date(`${date}T12:00:00Z`)
}

export const formatLongDate = (date: string): string => longDate.format(at(date))
export const formatDayMonth = (date: string): string => dayMonth.format(at(date))
export const weekdayLabel = (date: string): string => weekdayShort.format(at(date))
export const weekdayName = (date: string): string => weekdayLong.format(at(date))
export const monthName = (date: string): string => monthLong.format(at(date))
export const monthShortName = (month: number): string => monthShort.format(at(`2026-${String(month).padStart(2, '0')}-15`))
export const dayNumber = (date: string): number => Number(date.slice(8, 10))

/** "Week 49" for a date's ISO week. */
export function weekLabel(date: string): string {
  return `Week ${isoWeek(date).week}`
}

/** Heading and sub-line for a view: "Week 49" / "30 November to 6 December 2026". */
export function rangeLabels(route: OrazioRoute): { title: string; sub: string } {
  const { view, date } = route
  if (view === 'week') {
    const days = weekDates(date)
    const first = days[0] ?? date
    const last = days[6] ?? date
    return { title: weekLabel(first), sub: `${formatDayMonth(first)} to ${formatLongDate(last)}` }
  }
  if (view === 'day') return { title: weekdayName(date), sub: `${formatLongDate(date)}, ${weekLabel(date)}` }
  if (view === 'month') return { title: monthName(date), sub: date.slice(0, 4) }
  return { title: date.slice(0, 4), sub: 'Goals and milestones' }
}

export function timeRange(block: Pick<Block, 'start' | 'end'>): string {
  return `${formatTime(minutesOf(block.start))} to ${formatTime(minutesOf(block.end))}`
}

/** Status shown as text; planned blocks show nothing. */
export function statusLabel(status: Block['status']): string {
  switch (status) {
    case 'done':
    case 'auto-done':
      return 'Done'
    case 'partly':
      return 'Partly done'
    case 'skipped':
      return 'Skipped'
    case 'missed':
      return 'Missed'
    case 'cancelled':
      return 'Cancelled'
    default:
      return ''
  }
}

export const KIND_LABELS: Record<Block['kind'], string> = {
  lecture: 'Lecture',
  study: 'Study',
  training: 'Training',
  project: 'Project',
  game: 'Game',
  appointment: 'Appointment',
  other: 'Other',
}

export const STATUS_OPTIONS: readonly { value: Block['status']; label: string }[] = [
  { value: 'planned', label: 'Planned' },
  { value: 'done', label: 'Done' },
  { value: 'partly', label: 'Partly done' },
  { value: 'skipped', label: 'Skipped' },
  { value: 'cancelled', label: 'Cancelled' },
]

export const GOAL_TYPE_LABELS: Record<Goal['goalType'], string> = {
  study: 'Study',
  athletic: 'Athletic',
  learning: 'Learning',
  project: 'Project',
  personal: 'Personal',
}

/** Names for the eight goal colours, so a swatch has a name for screen readers. */
export const COLOUR_NAMES: Record<string, string> = {
  'goal-1': 'Coral',
  'goal-2': 'Amber',
  'goal-3': 'Olive',
  'goal-4': 'Green',
  'goal-5': 'Teal',
  'goal-6': 'Indigo',
  'goal-7': 'Orchid',
  'goal-8': 'Rose',
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const weekdayShortName = (isoDay: number): string => WEEKDAYS[isoDay - 1] ?? ''

export function describeRecurrence(rule: RecurrenceRule): string {
  const every = rule.interval === 1 ? '' : ` ${rule.interval}`
  if (rule.freq === 'weekly') {
    const days = (rule.byWeekday ?? []).map(weekdayShortName).join(', ')
    return `Every${every === '' ? '' : every} week${rule.interval === 1 ? '' : 's'}${days ? ` on ${days}` : ''}`
  }
  if (rule.freq === 'daily' && rule.interval === 1) return 'Every day'
  return `Every${every} days`
}

/** Date n days after `date`, for default ranges in forms. */
export const plusDays = addDays

/** "45 min", "2 h", "1 h 30": a length in minutes, empty for 0. */
export function durationLabel(minutes: number): string {
  const m = Math.round(minutes)
  if (m <= 0) return ''
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (h === 0) return `${rest} min`
  return rest === 0 ? `${h} h` : `${h} h ${rest}`
}

/** The same length for screen readers: "1 hour 30 minutes". */
export function durationSpoken(minutes: number): string {
  const m = Math.round(minutes)
  const h = Math.floor(m / 60)
  const rest = m % 60
  const parts = [h > 0 ? `${h} ${h === 1 ? 'hour' : 'hours'}` : '', rest > 0 ? `${rest} ${rest === 1 ? 'minute' : 'minutes'}` : ''].filter(Boolean)
  return parts.length > 0 ? parts.join(' ') : '0 minutes'
}
