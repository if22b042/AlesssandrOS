/** Week/day grid layout: which blocks fall on a day, where they sit, how overlaps split the column. Pure. */
import type { Block, Constraint } from '../../shared/types'
import { addDays, dateOf, minutesOf, weekdayOf } from './dates'

/** Visible hours of the grid: 06:00 to 24:00. */
export const GRID_START = 6 * 60
export const GRID_END = 24 * 60
export const MIN_BLOCK = 15

/** The hours a grid shows, in wall-clock minutes. Defaults to 06:00-24:00; preferences can change it. */
export interface Grid {
  start: number
  end: number
}
export const DEFAULT_GRID: Grid = { start: GRID_START, end: GRID_END }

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
 * the next midnight) clamp to 24:00. Null when the block is not on that day, and for all-day entries (they have their own row). Positions are wall-clock, so on the
 * 23- and 25-hour DST days a block that crosses the change keeps the hour labels aligned.
 */
export function spanOnDay(block: Pick<Block, 'id' | 'start' | 'end'> & { allDay?: boolean }, date: string): Span | null {
  if (block.allDay === true) return null
  const startMs = Date.parse(block.start)
  const endMs = Date.parse(block.end)
  const startDate = dateOf(startMs)
  const lastDate = dateOf(Math.max(endMs - 1000, startMs))
  if (startDate > date || lastDate < date) return null
  const startMin = startDate < date ? 0 : minutesOf(startMs)
  const endMin = lastDate > date || dateOf(endMs) > date ? 1440 : minutesOf(endMs)
  return { id: block.id, startMin, endMin: Math.min(1440, Math.max(endMin, startMin + MIN_BLOCK)) }
}

/** Top and height (percent of the grid) of a span, clamped to the shown hours. */
export function gridBox(startMin: number, endMin: number, grid: Grid = DEFAULT_GRID): { top: number; height: number } {
  const range = grid.end - grid.start
  const start = Math.min(Math.max(startMin, grid.start), grid.end)
  const end = Math.min(Math.max(endMin, grid.start), grid.end)
  return { top: ((start - grid.start) / range) * 100, height: ((end - start) / range) * 100 }
}

/** Spans wholly before / after the shown hours, so the grid can say "1 earlier" instead of hiding them silently. */
export function hiddenOutside(spans: readonly Span[], grid: Grid = DEFAULT_GRID): { before: Span[]; after: Span[] } {
  const sorted = [...spans].sort((a, b) => a.startMin - b.startMin)
  return { before: sorted.filter((s) => s.endMin <= grid.start), after: sorted.filter((s) => s.startMin >= grid.end) }
}

/** Planned minutes of a day: blocks that are not skipped or cancelled, clamped to the day. */
export function dayTotal(blocks: readonly (Pick<Block, 'id' | 'start' | 'end' | 'status'> & { allDay?: boolean })[], date: string): number {
  let total = 0
  for (const block of blocks) {
    if (block.status === 'skipped' || block.status === 'cancelled') continue
    const span = spanOnDay(block, date)
    if (span) total += span.endMin - span.startMin
  }
  return total
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Top-left of a floating card next to `anchor`: below it when it fits, above otherwise, kept inside the viewport. */
export function placeCard(anchor: Box, size: { width: number; height: number }, viewport: { width: number; height: number }, gap = 6): { left: number; top: number } {
  const below = anchor.top + anchor.height + gap
  const top = below + size.height <= viewport.height ? below : Math.max(gap, anchor.top - gap - size.height)
  const left = Math.max(gap, Math.min(anchor.left, viewport.width - size.width - gap))
  return { left, top }
}

/** Splits overlapping spans into side-by-side columns (greedy per overlap cluster). Spans outside the grid hours are dropped. */
export function layoutDay(spans: Span[], grid: Grid = DEFAULT_GRID): Placement[] {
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
    cluster.push({ ...span, col, cols: 1, ...gridBox(span.startMin, span.endMin, grid) })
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

export function windowBox(w: Window, grid: Grid = DEFAULT_GRID): { top: number; height: number } {
  return gridBox(w.startMin, w.endMin, grid)
}

/** Blocks (not cancelled or skipped) that overlap the span [startMs, endMs), except the one with `ignoreId`, by start time. */
export function overlapping<T extends Pick<Block, 'id' | 'start' | 'end' | 'status'> & { allDay?: boolean }>(blocks: readonly T[], startMs: number, endMs: number, ignoreId?: string): T[] {
  return blocks
    .filter((b) => b.id !== ignoreId && b.allDay !== true && b.status !== 'cancelled' && b.status !== 'skipped' && Date.parse(b.start) < endMs && Date.parse(b.end) > startMs)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
}
