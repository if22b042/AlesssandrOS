/** Calendar view options (FR-ORA preferences): defaults, clamping, and the grid they imply. Pure. */
import type { Settings } from '../../shared/types'
import { weekDates } from './dates'
import type { Grid } from './layout'

export type HourHeight = 'compact' | 'normal' | 'roomy'
export const HOUR_HEIGHTS: readonly HourHeight[] = ['compact', 'normal', 'roomy']

export interface CalendarPrefs {
  /** First visible hour, 0-12. */
  startHour: number
  /** Hour the grid ends at, 14-24. */
  endHour: number
  showWeekends: boolean
  hourHeight: HourHeight
}

export const DEFAULT_PREFS: CalendarPrefs = { startHour: 6, endHour: 24, showWeekends: true, hourHeight: 'normal' }

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback
}

/** Settings may lack the whole block or any key (old files); anything out of range is clamped, never rejected. */
export function resolvePrefs(raw: Settings['calendar'] | Partial<CalendarPrefs> | undefined): CalendarPrefs {
  const given: Partial<CalendarPrefs> = raw ?? {}
  return {
    startHour: clampInt(given.startHour, 0, 12, DEFAULT_PREFS.startHour),
    endHour: clampInt(given.endHour, 14, 24, DEFAULT_PREFS.endHour),
    showWeekends: typeof given.showWeekends === 'boolean' ? given.showWeekends : DEFAULT_PREFS.showWeekends,
    hourHeight: HOUR_HEIGHTS.find((h) => h === given.hourHeight) ?? DEFAULT_PREFS.hourHeight,
  }
}

export function gridOf(prefs: CalendarPrefs): Grid {
  return { start: prefs.startHour * 60, end: prefs.endHour * 60 }
}

/** Days a week view shows: all seven, or Monday to Friday when weekends are off. */
export function weekColumns(date: string, showWeekends: boolean): string[] {
  const days = weekDates(date)
  return showWeekends ? days : days.slice(0, 5)
}
