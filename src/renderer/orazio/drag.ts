/** Snap and drag math for creating, moving and resizing blocks. Pure: pixels and minutes in, ISO times out. */
import { addDays, dateOf, instantAt, isoAt, minutesOf, formatIso } from './dates'
import { GRID_END, GRID_START, MIN_BLOCK } from './layout'

export const SNAP = 15
const DEFAULT_NEW_BLOCK = 60

export function snap(minutes: number, step: number = SNAP): number {
  return Math.round(minutes / step) * step
}

/** Pointer offset inside the grid (px from its top) -> snapped wall-clock minutes within 06:00-24:00. */
export function minutesAtOffset(y: number, gridHeight: number): number {
  if (gridHeight <= 0) return GRID_START
  const raw = GRID_START + (y / gridHeight) * (GRID_END - GRID_START)
  return Math.min(GRID_END, Math.max(GRID_START, snap(raw)))
}

export interface DaySpan {
  date: string
  startMin: number
  endMin: number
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
export function movedTimes(start: string, end: string, deltaMin: number, dayDelta: number): Times {
  const startMs = Date.parse(start)
  const durationMs = Date.parse(end) - startMs
  const date = addDays(dateOf(startMs), dayDelta)
  const startMin = Math.min(1440 - MIN_BLOCK, Math.max(0, snap(minutesOf(startMs) + deltaMin)))
  const newStart = instantAt(date, startMin)
  return { start: formatIso(newStart), end: formatIso(newStart + durationMs) }
}

/** Moves the end of a block to `endMin` on the day it ends (snapped, at least 15 minutes after the start). */
export function resizedTimes(start: string, end: string, endMin: number): Times {
  const startMs = Date.parse(start)
  const endDate = dateOf(Math.max(Date.parse(end) - 1000, startMs))
  const wanted = instantAt(endDate, Math.min(1440, snap(endMin)))
  return { start, end: formatIso(Math.max(wanted, startMs + MIN_BLOCK * 60_000)) }
}

/** The end of a block as wall-clock minutes on its last day (24:00 for an end at midnight). */
export function endMinutes(start: string, end: string): number {
  const endMs = Date.parse(end)
  const lastDate = dateOf(Math.max(endMs - 1000, Date.parse(start)))
  return dateOf(endMs) > lastDate ? 1440 : minutesOf(endMs)
}

export function timesOfSpan(span: DaySpan): Times {
  return { start: isoAt(span.date, span.startMin), end: isoAt(span.date, span.endMin) }
}
