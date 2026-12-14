/** Snap and drag math for creating, moving and resizing blocks. Pure: pixels and minutes in, ISO times out. */
import { addDays, dateOf, daysBetween, instantAt, isoAt, minutesOf, formatIso } from './dates'
import { DEFAULT_GRID, MIN_BLOCK, type Grid } from './layout'

export const SNAP = 15
const DEFAULT_NEW_BLOCK = 60

export function snap(minutes: number, step: number = SNAP): number {
  return Math.round(minutes / step) * step
}

/** Pointer offset inside the grid (px from its top) -> snapped wall-clock minutes within the shown hours. */
export function minutesAtOffset(y: number, gridHeight: number, grid: Grid = DEFAULT_GRID, step: number = SNAP): number {
  if (gridHeight <= 0) return grid.start
  const raw = grid.start + (y / gridHeight) * (grid.end - grid.start)
  return Math.min(grid.end, Math.max(grid.start, snap(raw, step)))
}

export interface DaySpan {
  date: string
  startMin: number
  endMin: number
  /** Day the span ends on, when it runs past midnight into a later day. */
  endDate?: string
}

/**
 * Span of a drag on an empty column from `anchorMin` to `currentMin`, in either direction.
 * A plain click (no movement) proposes an hour; a drag is never shorter than 15 minutes.
 */
export function createSpan(date: string, anchorMin: number, currentMin: number): DaySpan {
  const startMin = Math.min(anchorMin, currentMin)
  let endMin = Math.max(anchorMin, currentMin)
  if (anchorMin === currentMin) endMin = startMin + DEFAULT_NEW_BLOCK
  else endMin = Math.max(endMin, startMin + MIN_BLOCK)
  if (endMin > 1440) return { date, startMin: Math.max(0, 1440 - (endMin - startMin)), endMin: 1440 }
  return { date, startMin, endMin }
}

export interface Times {
  start: string
  end: string
}

/**
 * Moves a block by whole days and snapped minutes, keeping its real duration.
 * The start is held inside its (new) day so a drag cannot push a block across midnight by accident.
 */
export function movedTimes(start: string, end: string, deltaMin: number, dayDelta: number, step: number = SNAP): Times {
  const startMs = Date.parse(start)
  const durationMs = Date.parse(end) - startMs
  const date = addDays(dateOf(startMs), dayDelta)
  const startMin = Math.min(1440 - MIN_BLOCK, Math.max(0, snap(minutesOf(startMs) + deltaMin, step)))
  const newStart = instantAt(date, startMin)
  return { start: formatIso(newStart), end: formatIso(newStart + durationMs) }
}

/** Moves the end of a block to `endMin` on the day it ends (snapped, at least 15 minutes after the start). */
export function resizedTimes(start: string, end: string, endMin: number, step: number = SNAP): Times {
  const startMs = Date.parse(start)
  const endDate = dateOf(Math.max(Date.parse(end) - 1000, startMs))
  const wanted = instantAt(endDate, Math.min(1440, snap(endMin, step)))
  return { start, end: formatIso(Math.max(wanted, startMs + MIN_BLOCK * 60_000)) }
}

/** Moves the start of a block to `startMin` on the day it starts (snapped, at least 15 minutes before the end). */
export function resizedStart(start: string, end: string, startMin: number, step: number = SNAP): Times {
  const wanted = instantAt(dateOf(start), Math.max(0, snap(startMin, step)))
  return { start: formatIso(Math.min(wanted, Date.parse(end) - MIN_BLOCK * 60_000)), end }
}

/** The end of a block as wall-clock minutes on its last day (24:00 for an end at midnight). */
export function endMinutes(start: string, end: string): number {
  const endMs = Date.parse(end)
  const lastDate = dateOf(Math.max(endMs - 1000, Date.parse(start)))
  return dateOf(endMs) > lastDate ? 1440 : minutesOf(endMs)
}

/**
 * Times typed in the editor. An end at or before midnight of the same clock means the next day (22:00 to 02:00);
 * an entry that already lasts longer than a day keeps its number of days. Null when there is no length.
 */
export function editedTimes(original: Times, date: string, startMin: number, endMin: number): Times | null {
  if (startMin === endMin) return null
  const days = daysBetween(dateOf(original.start), dateOf(original.end))
  const long = days > 1 || (days === 1 && minutesOf(original.end) > minutesOf(original.start))
  const offset = long ? days : endMin > startMin ? 0 : 1
  const start = isoAt(date, startMin)
  const end = isoAt(addDays(date, offset), endMin)
  return Date.parse(end) > Date.parse(start) ? { start, end } : null
}

/** Span of a drag on an empty column from one point to another, possibly on a later day (21:00 to 10:00 next day). */
export function createSpanAcross(from: { date: string; min: number }, to: { date: string; min: number }): DaySpan {
  if (from.date === to.date) return createSpan(from.date, from.min, to.min)
  const [a, b] = from.date < to.date ? [from, to] : [to, from]
  return { date: a.date, startMin: a.min, endMin: b.min, endDate: b.date }
}

export function timesOfSpan(span: DaySpan): Times {
  return { start: isoAt(span.date, span.startMin), end: isoAt(span.endDate ?? span.date, span.endMin) }
}
