/** Pure helpers for the Tito screen: time text, ranges, row selection. No DOM, no I/O. */
import type { TitoRow, TitoSummary } from '../../shared/tito'

export type RangeView = 'today' | 'week'
export type GroupBy = 'app' | 'site' | 'category' | 'project' | 'device'

const DAY_MS = 86_400_000

/** 125 -> "2:05". Rounded to the nearest minute. */
export function hmm(minutes: number): string {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() // 0 = Sunday
  return shift(date, -((weekday + 6) % 7))
}

/** Inclusive range to load: the day, or Monday to Sunday of the week, `back` days/weeks before today. */
export function rangeFor(view: RangeView, today: string, back = 0): { from: string; to: string } {
  if (view === 'today') {
    const day = shift(today, -back)
    return { from: day, to: day }
  }
  const from = shift(weekStart(today), -7 * back)
  return { from, to: shift(from, 6) }
}

const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
export const dayLabel = (date: string): string => dayFmt.format(new Date(`${date}T12:00:00Z`))
const shortFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const longFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** Name of the period being shown: "Today", "Last week", "3 Nov – 9 Nov". */
export function periodLabel(view: RangeView, from: string, to: string, back: number): string {
  if (view === 'today') {
    if (back === 0) return 'Today'
    if (back === 1) return 'Yesterday'
    return longFmt.format(new Date(`${from}T12:00:00Z`))
  }
  if (back === 0) return 'This week'
  if (back === 1) return 'Last week'
  const f = (d: string): string => shortFmt.format(new Date(`${d}T12:00:00Z`))
  return `${f(from)} – ${f(to)}`
}

/** One row per day of the range, zero where Tito saw nothing. */
export function dayRows(summary: TitoSummary): TitoRow[] {
  const known = new Map(summary.days.map((d) => [d.date, d.minutes]))
  const rows: TitoRow[] = []
  for (let date = summary.from; date <= summary.to && rows.length < 31; date = shift(date, 1)) rows.push({ label: dayLabel(date), minutes: known.get(date) ?? 0 })
  return rows
}

export function rowsFor(summary: TitoSummary, by: GroupBy): TitoRow[] {
  switch (by) {
    case 'app':
      return summary.apps
    case 'site':
      return summary.sites
    case 'category':
      return summary.categories
    case 'project':
      return summary.projects
    case 'device':
      return summary.devices.map((d) => ({ label: d.device, minutes: d.minutes }))
  }
}

export const GROUP_LABEL: Record<GroupBy, string> = { app: 'Apps', site: 'Sites', category: 'Categories', project: 'Projects', device: 'Devices' }

export const EMPTY_GROUP_TEXT: Record<GroupBy, string> = {
  app: 'No app time in this period.',
  site: 'No websites recognised in this period.',
  category: 'No categories in this period.',
  project: 'No project matched a window title in this period.',
  device: 'No device recorded in this period.',
}

/** "a, b ,c" -> ["a","b","c"]: trimmed, de-duplicated, no empties. */
export function parseList(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of text.split(',')) {
    const item = part.trim()
    if (item !== '' && !seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase())
      out.push(item)
    }
  }
  return out
}

/** Whole minutes from a number field; undefined when blank, fractional or outside 1..240. */
export function parseMinutes(text: string): number | undefined {
  if (!/^\d{1,3}$/.test(text.trim())) return undefined
  const n = Number(text)
  return n >= 1 && n <= 240 ? n : undefined
}

export const listText = (list: readonly string[]): string => list.join(', ')
