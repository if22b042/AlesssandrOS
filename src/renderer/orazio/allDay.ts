/** Vacations and all-day entries (Block.allDay): day-range selection, times, and the bars of a week row. Pure: no DOM. */
import type { Block } from '../../shared/types'
import { addDays, dateOf, daysBetween, isoAt } from './dates'
import { formatDayMonth, monthShortName, weekdayLabel } from './format'

export interface DayRange {
  from: string
  to: string
}

/** A selected range plus the day it was started from, so Shift+click can extend it. */
export interface DaySelection extends DayRange {
  anchor: string
}

export type AllDayBlock = Pick<Block, 'id' | 'start' | 'end'> & { allDay?: boolean }

export const isAllDay = (block: { allDay?: boolean }): boolean => block.allDay === true

/** The range between two days, in either order. */
export function selectRange(anchor: string, day: string): DaySelection {
  return anchor <= day ? { from: anchor, to: day, anchor } : { from: day, to: anchor, anchor }
}

export const inRange = (date: string, range: DayRange): boolean => date >= range.from && date <= range.to

/** Number of days in a range, both ends counted. */
export const dayCount = (range: DayRange): number => daysBetween(range.from, range.to) + 1

/** Start and end of an all-day entry: 00:00 of the first day to 00:00 of the day after the last (DST-safe). */
export function allDayTimes(range: DayRange): { start: string; end: string } {
  return { start: isoAt(range.from, 0), end: isoAt(addDays(range.to, 1), 0) }
}

/** Days an all-day entry covers, from its start and end instants. */
export function allDayRange(block: Pick<Block, 'start' | 'end'>): DayRange {
  const start = Date.parse(block.start)
  return { from: dateOf(start), to: dateOf(Math.max(Date.parse(block.end) - 1000, start)) }
}

/** "Mon 1 – Wed 3 Dec, 3 days", "Sun 30 Nov – Wed 3 Dec, 4 days", or "Mon 1 Dec" for one day. */
export function rangeLabel(range: DayRange): string {
  const day = (date: string): string => `${weekdayLabel(date)} ${Number(date.slice(8, 10))}`
  const month = (date: string): string => monthShortName(Number(date.slice(5, 7)))
  if (range.from === range.to) return `${day(range.from)} ${month(range.from)}`
  const head = range.from.slice(0, 7) === range.to.slice(0, 7) ? day(range.from) : `${day(range.from)} ${month(range.from)}`
  return `${head} – ${day(range.to)} ${month(range.to)}, ${daysLabel(dayCount(range))}`
}

/** "3 days" / "1 day". */
export const daysLabel = (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}`

/** Title of a toast or card: "Mon 1 – Wed 3 Dec". */
export function datesLabel(range: DayRange): string {
  if (range.from === range.to) return `${weekdayLabel(range.from)} ${formatDayMonth(range.from)}`
  return `${weekdayLabel(range.from)} ${formatDayMonth(range.from)} to ${weekdayLabel(range.to)} ${formatDayMonth(range.to)}`
}

export interface AllDayBar<T extends AllDayBlock = Block> {
  block: T
  /** Column indexes inside `dates`, both inclusive. */
  startCol: number
  endCol: number
  lane: number
  /** The entry begins before / continues after the shown dates, so that end is square. */
  openStart: boolean
  openEnd: boolean
}

/**
 * Bars for the all-day entries that touch `dates` (consecutive days, e.g. one week row), clipped to them, stacked in
 * lanes: earlier and longer entries first, each placed in the first lane that is free over its columns.
 */
export function allDayBars<T extends AllDayBlock>(blocks: readonly T[], dates: readonly string[]): AllDayBar<T>[] {
  const first = dates[0]
  const last = dates[dates.length - 1]
  if (first === undefined || last === undefined) return []
  const items = blocks
    .filter(isAllDay)
    .map((block) => ({ block, range: allDayRange(block) }))
    .filter(({ range }) => range.from <= last && range.to >= first)
    .sort((a, b) => a.range.from.localeCompare(b.range.from) || b.range.to.localeCompare(a.range.to) || a.block.id.localeCompare(b.block.id))
  const laneEnds: number[] = []
  return items.map(({ block, range }) => {
    const startCol = range.from < first ? 0 : daysBetween(first, range.from)
    const endCol = range.to > last ? dates.length - 1 : daysBetween(first, range.to)
    let lane = laneEnds.findIndex((end) => end < startCol)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = endCol
    return { block, startCol, endCol, lane, openStart: range.from < first, openEnd: range.to > last }
  })
}

/** Number of lanes a set of bars needs. */
export const laneCount = (bars: readonly AllDayBar[]): number => bars.reduce((n, bar) => Math.max(n, bar.lane + 1), 0)

/** Timed blocks (not all-day) that start inside the range and are not cancelled; they stay as they are when a vacation covers them. */
export function timedInRange(blocks: readonly (AllDayBlock & { status?: Block['status'] })[], range: DayRange): number {
  const from = Date.parse(isoAt(range.from, 0))
  const to = Date.parse(isoAt(addDays(range.to, 1), 0))
  return blocks.filter((b) => !isAllDay(b) && b.status !== 'cancelled' && Date.parse(b.start) < to && Date.parse(b.end) > from).length
}
