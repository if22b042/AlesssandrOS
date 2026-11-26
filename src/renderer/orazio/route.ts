/** Orazio's slice of the hash route: `#orazio/week/2026-11-30`. Pure: no DOM. */
import { addDays, addMonths, isValidDate, weekDates } from './dates'

export type View = 'week' | 'day' | 'month' | 'year'
export const VIEWS: readonly View[] = ['week', 'day', 'month', 'year']

export interface OrazioRoute {
  view: View
  /** Any date inside the shown range (YYYY-MM-DD). */
  date: string
}

/** Unknown view -> week, unknown or malformed date -> `today`. */
export function parseOrazioHash(hash: string, today: string): OrazioRoute {
  const segments = hash.replace(/^#\/?/, '').split('/')
  const view = VIEWS.find((v) => v === segments[1]) ?? 'week'
  const date = segments[2] !== undefined && isValidDate(segments[2]) ? segments[2] : today
  return { view, date }
}

export function formatOrazioHash(route: OrazioRoute): string {
  return `orazio/${route.view}/${route.date}`
}

/** Previous (-1) or next (+1) range of the same view. */
export function shiftRoute(route: OrazioRoute, direction: -1 | 1): OrazioRoute {
  const { view, date } = route
  if (view === 'week') return { view, date: addDays(date, 7 * direction) }
  if (view === 'day') return { view, date: addDays(date, direction) }
  if (view === 'month') return { view, date: addMonths(date, direction) }
  return { view, date: `${Number(date.slice(0, 4)) + direction}-01-01` }
}

/** Dates the view needs data for (inclusive). Month view covers its whole Monday-to-Sunday grid. */
export function visibleRange(route: OrazioRoute): { from: string; to: string } {
  const { view, date } = route
  if (view === 'day') return { from: date, to: date }
  if (view === 'week') {
    const days = weekDates(date)
    return { from: days[0] ?? date, to: days[6] ?? date }
  }
  if (view === 'month') {
    const first = `${date.slice(0, 7)}-01`
    const next = addMonths(first, 1)
    return { from: weekDates(first)[0] ?? first, to: weekDates(addDays(next, -1))[6] ?? next }
  }
  const year = date.slice(0, 4)
  return { from: `${year}-01-01`, to: `${year}-12-31` }
}
