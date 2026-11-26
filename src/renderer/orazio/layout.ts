/** Week/day grid layout: which blocks fall on a day, where they sit, how overlaps split the column. Pure. */
import type { Block, Constraint } from '../../shared/types'
import { addDays, dateOf, minutesOf, weekdayOf } from './dates'

/** Visible hours of the grid: 06:00 to 24:00. */
export const GRID_START = 6 * 60
export const GRID_END = 24 * 60
export const MIN_BLOCK = 15

export interface Span {
  id: string
  /** Wall-clock minutes since local midnight, clamped to the day. */
  startMin: number
  endMin: number
}

export interface Placement extends Span {
  /** Column inside the overlap cluster, 0-based. */
  col: number
  /** Number of columns in the cluster. */
  cols: number
  /** Percent of the grid height. */
  top: number
  height: number
}

/**
 * Span of a block on `date` in wall-clock minutes: starts before the day clamp to 00:00, ends after it (or exactly at
 * the next midnight) clamp to 24:00. Null when the block is not on that day. Positions are wall-clock, so on the
 * 23- and 25-hour DST days a block that crosses the change keeps the hour labels aligned.
 */
export function spanOnDay(block: Pick<Block, 'id' | 'start' | 'end'>, date: string): Span | null {
  const startMs = Date.parse(block.start)
  const endMs = Date.parse(block.end)
  const startDate = dateOf(startMs)
  const lastDate = dateOf(Math.max(endMs - 1000, startMs))
  if (startDate > date || lastDate < date) return null
  const startMin = startDate < date ? 0 : minutesOf(startMs)
  const endMin = lastDate > date || dateOf(endMs) > date ? 1440 : minutesOf(endMs)
  return { id: block.id, startMin, endMin: Math.min(1440, Math.max(endMin, startMin + MIN_BLOCK)) }
}

function gridBox(startMin: number, endMin: number): { top: number; height: number } {
  const range = GRID_END - GRID_START
  const start = Math.min(Math.max(startMin, GRID_START), GRID_END)
  const end = Math.min(Math.max(endMin, GRID_START), GRID_END)
  return { top: ((start - GRID_START) / range) * 100, height: ((end - start) / range) * 100 }
}

/** Splits overlapping spans into side-by-side columns (greedy per overlap cluster). Spans outside 06-24 are dropped. */
export function layoutDay(spans: Span[]): Placement[] {
  const sorted = [...spans].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
  const placed: Placement[] = []
  let cluster: Placement[] = []
  let clusterEnd = 0
  let columnEnds: number[] = []

  const flush = (): void => {
    for (const p of cluster) p.cols = columnEnds.length
    placed.push(...cluster)
    cluster = []
    columnEnds = []
  }

  for (const span of sorted) {
    if (cluster.length > 0 && span.startMin >= clusterEnd) flush()
    let col = columnEnds.findIndex((end) => end <= span.startMin)
    if (col === -1) {
      col = columnEnds.length
      columnEnds.push(span.endMin)
    } else {
      columnEnds[col] = span.endMin
    }
    clusterEnd = cluster.length === 0 ? span.endMin : Math.max(clusterEnd, span.endMin)
    cluster.push({ ...span, col, cols: 1, ...gridBox(span.startMin, span.endMin) })
  }
  flush()
  return placed.filter((p) => p.height > 0)
}

/** Constraint window on a day, in wall-clock minutes. */
export interface Window {
  id: string
  label: string
  kind: Constraint['kind']
  startMin: number
  endMin: number
}

function toMin(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
}

/** Constraint windows that touch `date`. A window with end <= start wraps past midnight into the next day. */
export function windowsOnDay(constraints: Constraint[], date: string): Window[] {
  const today = weekdayOf(date)
  const yesterday = weekdayOf(addDays(date, -1))
  const out: Window[] = []
  for (const c of constraints) {
    const start = toMin(c.startTime)
    const end = toMin(c.endTime)
    const wraps = end <= start
    const base = { id: c.id, label: c.label, kind: c.kind }
    if (c.weekdays.includes(today)) out.push({ ...base, startMin: start, endMin: wraps ? 1440 : end })
    if (wraps && c.weekdays.includes(yesterday) && end > 0) out.push({ ...base, startMin: 0, endMin: end })
  }
  return out
}

export function windowBox(w: Window): { top: number; height: number } {
  return gridBox(w.startMin, w.endMin)
}
