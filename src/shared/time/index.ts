/** Owner: B5a. Pure functions; stubs until implemented. All times Europe/Vienna, week starts Monday. */
import type { Block, Constraint } from '../types'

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

/** Occurrences of a recurring block that start within [from, to]; honours until/count/exceptions. */
export function expandRecurrence(_block: Block, _from: string, _to: string): Occurrence[] {
  throw new Error('not implemented: B5a')
}

/** ISO 8601 week number and week-year of a date (YYYY-MM-DD or ISO date-time). */
export function isoWeek(_date: string): { year: number; week: number } {
  throw new Error('not implemented: B5a')
}

/** True if [start, end) overlaps any of the constraints (FR-ORA-16). */
export function overlapsConstraint(_start: string, _end: string, _constraints: Constraint[]): boolean {
  throw new Error('not implemented: B5a')
}

export function countdown(_now: string, _target: string): Countdown {
  throw new Error('not implemented: B5a')
}
