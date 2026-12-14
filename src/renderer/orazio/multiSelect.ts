/** Multi-day selection maths: which blocks a day range or a marquee picks, and how a pick combines with the current selection. Pure: no DOM. */
import type { Block } from '../../shared/types'
import { dateOf } from './dates'
import { isAllDay, rangeLabel, type DayRange } from './allDay'

export type PickMode = 'replace' | 'add' | 'toggle'

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Box between two points, in either order. */
export function boxOf(x1: number, y1: number, x2: number, y2: number): Box {
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) }
}

/** Boxes that share any area; touching edges do not count. */
export const boxesTouch = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Ids of the timed, not cancelled blocks that start on a day of the range. */
export function blockIdsInDays(blocks: readonly Block[], range: DayRange): string[] {
  return blocks.filter((b) => !isAllDay(b) && b.status !== 'cancelled' && dateOf(b.start) >= range.from && dateOf(b.start) <= range.to).map((b) => b.id)
}

/** Ids of the items whose box touches the marquee. */
export const idsInBox = (items: readonly { id: string; box: Box }[], marquee: Box): string[] => items.filter((i) => boxesTouch(i.box, marquee)).map((i) => i.id)

/** Combines a pick with the current selection: replace, add (union), or toggle (all picked already selected -> remove them, else add). */
export function applyPick(current: readonly string[], picked: readonly string[], mode: PickMode): string[] {
  if (mode === 'replace') return [...picked]
  const have = new Set(current)
  if (mode === 'toggle' && picked.length > 0 && picked.every((id) => have.has(id))) {
    const drop = new Set(picked)
    return current.filter((id) => !drop.has(id))
  }
  return [...current, ...picked.filter((id) => !have.has(id))]
}

/** Modifier keys to pick mode: Shift or Ctrl add (marquee) / toggle (click). */
export const pickMode = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, click: boolean): PickMode => (e.ctrlKey || e.metaKey ? (click ? 'toggle' : 'add') : e.shiftKey ? 'add' : 'replace')

/** The Monday-to-Sunday style run of dates of a week row as a range. */
export const weekRange = (dates: readonly string[]): DayRange | null => (dates.length === 0 ? null : { from: dates[0] ?? '', to: dates[dates.length - 1] ?? '' })

/** Span of the selected blocks' days, or null when nothing is selected. */
export function selectionSpan(blocks: readonly Block[]): DayRange | null {
  if (blocks.length === 0) return null
  const days = blocks.map((b) => dateOf(b.start)).sort()
  return { from: days[0] ?? '', to: days[days.length - 1] ?? '' }
}

/** "6 blocks · Tue 2 – Thu 4 Dec, 3 days", or "6 blocks" if empty/unknown. */
export function selectionLabel(count: number, span: DayRange | null): string {
  const noun = `${count} ${count === 1 ? 'block' : 'blocks'}`
  return span ? `${noun} · ${rangeLabel(span)}` : noun
}
