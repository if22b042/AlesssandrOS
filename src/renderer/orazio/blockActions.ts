/**
 * Pure block edits for the right-click menu, shortcuts, quick add and (later) the Plan screen: each builder takes the
 * editable fields (or times) of a block and returns new ones. No I/O, no ids except through the injected `newId`.
 *
 * Copies (duplicate, copy to, paste) start from `copyOf`: they are new manual blocks, so they carry no `seriesId`,
 * no recurrence and no `taskId` (a copy of a task block must not reset the task a second time when marked done),
 * and they start as planned. Time of day, length, title, kind, goal, place and "away from" are kept.
 */
import type { Block } from '../../shared/types'
import { addDays, dateOf, daysBetween, formatIso, instantAt, minutesOf } from './dates'
import type { Times } from './drag'
import { MIN_BLOCK } from './layout'
import { planDelete, planEdit, type BlockFields, type EditPlan } from './recurrence'

export type { Times }

const MINUTE_MS = 60_000

export const LENGTHS: readonly number[] = [15, 30, 45, 60, 90, 120, 180]

const DEFAULT_MINUTES: Record<Block['kind'], number> = { study: 90, lecture: 90, training: 60, appointment: 60, project: 90, game: 60, other: 60 }

export function defaultMinutes(kind: Block['kind']): number {
  return DEFAULT_MINUTES[kind]
}

export function lengthMinutes(times: Times): number {
  return Math.round((Date.parse(times.end) - Date.parse(times.start)) / MINUTE_MS)
}

/** Shifts a block by minutes (kept inside its day) and whole calendar days (same time of day), keeping its length. */
export function shiftTimes(times: Times, minutes: number, days = 0): Times {
  const startMs = Date.parse(times.start)
  const length = Date.parse(times.end) - startMs
  const startMin = Math.min(1440 - MIN_BLOCK, Math.max(0, minutesOf(startMs) + minutes))
  const start = instantAt(addDays(dateOf(startMs), days), startMin)
  return { start: formatIso(start), end: formatIso(start + length) }
}

/** The same time of day and length on another date. */
export function onDate(times: Times, date: string): Times {
  return shiftTimes(times, 0, daysBetween(dateOf(times.start), date))
}

/** The same length starting at a wall-clock time on a date. */
export function atTime(times: Times, date: string, startMin: number): Times {
  const length = Date.parse(times.end) - Date.parse(times.start)
  const start = instantAt(date, startMin)
  return { start: formatIso(start), end: formatIso(start + length) }
}

/** Times of a duplicate: right after the original, same length, same day; across midnight it goes to the next day at the same time. */
export function duplicateTimes(times: Times): Times {
  const length = Date.parse(times.end) - Date.parse(times.start)
  const start = Date.parse(times.end)
  const end = start + length
  const midnight = instantAt(addDays(dateOf(times.start), 1), 0)
  if (end > midnight || start >= midnight) return shiftTimes(times, 0, 1)
  return { start: formatIso(start), end: formatIso(end) }
}

export function setLength(times: Times, minutes: number): Times {
  return { start: times.start, end: formatIso(Date.parse(times.start) + Math.max(MIN_BLOCK, minutes) * MINUTE_MS) }
}

/** Fields of a new block copied from `fields` (see the file comment), at `times`. */
export function copyOf(fields: BlockFields, times: Times): BlockFields {
  const copy: BlockFields = { ...fields, ...times, status: 'planned' }
  delete copy.recurrence
  return copy
}

export function withStatus(fields: BlockFields, status: Block['status']): BlockFields {
  return { ...fields, status }
}

export function withKind(fields: BlockFields, kind: Block['kind']): BlockFields {
  return { ...fields, kind }
}

/** `goal` undefined removes the goal. */
export function withGoal(fields: BlockFields, goal: string | undefined): BlockFields {
  const next = { ...fields }
  if (goal === undefined) delete next.goal
  else next.goal = goal
  return next
}

export function withTimes(fields: BlockFields, times: Times): BlockFields {
  return { ...fields, ...times }
}

/** Toggle used by the quick done tick: done (or auto-done) goes back to planned, anything else becomes done. */
export function toggledDone(status: Block['status']): Block['status'] {
  return status === 'done' || status === 'auto-done' ? 'planned' : 'done'
}

/** "Moved" when only the position changed, "Resized" when the length changed. */
export function changeVerb(before: Times, after: Times): 'Moved' | 'Resized' {
  return lengthMinutes(before) === lengthMinutes(after) ? 'Moved' : 'Resized'
}

export interface ManyArgs {
  targets: readonly Block[]
  /** Series block of a shown block, if it belongs to one. */
  seriesOf: (block: Block) => Block | undefined
  newId: () => string
}

/**
 * One edit plan for several blocks (bulk menu, multi-select drag). Occurrences of repeating blocks are changed
 * "this one only", never the whole series, so no scope question is needed. Two occurrences of the same series add
 * their exceptions one after the other, so neither is lost. `fields` returning null deletes that block.
 */
export function planMany(args: ManyArgs & { fields: (block: Block) => BlockFields | null }): EditPlan {
  const put = new Map<string, Block>()
  const remove = new Set<string>()
  for (const target of args.targets) {
    const series = target.seriesId === undefined ? undefined : (put.get(target.seriesId) ?? args.seriesOf(target))
    const fields = args.fields(target)
    const plan = fields === null ? planDelete({ target, series, scope: 'this' }) : planEdit({ target, series, fields, scope: 'this', newId: args.newId })
    for (const block of plan.put) put.set(block.id, block)
    for (const id of plan.remove) remove.add(id)
  }
  return { put: [...put.values()], remove: [...remove] }
}

