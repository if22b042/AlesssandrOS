/** Chart scale math for the progress screens. Pure: no DOM. */
import { isoWeek } from '../../shared/time'

export interface Scale {
  (value: number): number
}

/** Linear map from a domain to a range; a zero-width domain maps to the middle of the range. */
export function scaleLinear(d0: number, d1: number, r0: number, r1: number): Scale {
  if (d1 === d0) return () => (r0 + r1) / 2
  return (value) => r0 + ((value - d0) / (d1 - d0)) * (r1 - r0)
}

function niceStep(raw: number): number {
  const exp = Math.floor(Math.log10(raw))
  const base = 10 ** exp
  const f = raw / base
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10
  return nice * base
}

export interface Axis {
  min: number
  max: number
  ticks: number[]
}

/**
 * Round tick values covering [min, max] with about `target` intervals. The axis never reaches further
 * than one step past the data, so the plot is not mostly empty. A flat series gets a small window around it.
 */
export function niceAxis(min: number, max: number, target = 4): Axis {
  let lo = min
  let hi = max
  if (hi === lo) {
    const pad = lo === 0 ? 1 : Math.abs(lo) * 0.05
    lo -= pad
    hi += pad
  }
  const step = niceStep((hi - lo) / Math.max(1, target))
  const first = Math.floor(lo / step + 1e-9) * step
  const last = Math.ceil(hi / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = first; v <= last + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6)
  return { min: first, max: last, ticks }
}

/** Bars start at zero: axis from 0 to a nice maximum. */
export function barAxis(max: number, target = 4): Axis {
  return niceAxis(0, max <= 0 ? 1 : max, target)
}

/** Indices to label on a category or time axis: at most `limit`, always first and last. */
export function labelIndices(count: number, limit: number): number[] {
  if (count <= 0) return []
  if (count <= limit) return Array.from({ length: count }, (_, i) => i)
  const out = new Set<number>()
  for (let i = 0; i < limit; i++) out.add(Math.round((i * (count - 1)) / (limit - 1)))
  return [...out]
}

export interface WeekCell {
  isoYear: number
  isoWeek: number
}

const DAY_MS = 86_400_000

function mondayOf(week: WeekCell): number {
  const jan4 = Date.UTC(week.isoYear, 0, 4)
  const dow = new Date(jan4).getUTCDay() || 7
  return jan4 - (dow - 1) * DAY_MS + (week.isoWeek - 1) * 7 * DAY_MS
}

/** Every ISO week from the first to the last entry, with `empty` for weeks that have no entry. */
export function fillWeeks<T extends WeekCell>(entries: T[], empty: (week: WeekCell) => T, keepLast?: number): T[] {
  const first = entries[0]
  const last = entries[entries.length - 1]
  if (!first || !last) return []
  const byKey = new Map(entries.map((e) => [`${e.isoYear}-${e.isoWeek}`, e] as const))
  const out: T[] = []
  const end = mondayOf(last)
  for (let monday = mondayOf(first); monday <= end; monday += 7 * DAY_MS) {
    const w = isoWeek(new Date(monday).toISOString().slice(0, 10))
    const cell = { isoYear: w.year, isoWeek: w.week }
    out.push(byKey.get(`${cell.isoYear}-${cell.isoWeek}`) ?? empty(cell))
  }
  return keepLast === undefined ? out : out.slice(-keepLast)
}

export function weekLabel(week: WeekCell): string {
  return `W${week.isoWeek}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `2026-11-26` -> `26 Nov`. */
export function shortDate(date: string): string {
  const month = MONTHS[Number(date.slice(5, 7)) - 1]
  return `${Number(date.slice(8, 10))} ${month ?? ''}`.trim()
}
