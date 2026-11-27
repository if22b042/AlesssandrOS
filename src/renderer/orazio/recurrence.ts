/**
 * Editing recurring blocks (docs/ARCHITECTURE.md, "Recurring blocks"). Turns "edit this one / the whole series"
 * into the entity writes that follow. Pure: no I/O; ids come from the caller.
 */
import type { Block, RecurrenceRule } from '../../shared/types'
import { addDays, dateOf, daysBetween, formatIso, instantAt, minutesOf } from './dates'

export type Scope = 'this' | 'series'

/** What the editor can change on a block. Optional text fields are omitted (not blank) when unset. */
export interface BlockFields {
  title: string
  kind: Block['kind']
  start: string
  end: string
  outdoor: boolean
  status: Block['status']
  goal?: string
  location?: string
  recurrence?: RecurrenceRule
  /** Task groups the user is away from during the block (FR-ORA-21). */
  awayFrom?: string[]
  /** Vacation / all-day entry (see Block.allDay) and whether it leaves planning free. */
  allDay?: boolean
  free?: boolean
}

export interface EditPlan {
  put: Block[]
  remove: string[]
}

/** Parsed id of a virtual occurrence: `<seriesId>@<YYYY-MM-DD>`. */
export function parseOccurrenceId(id: string): { seriesId: string; date: string } | null {
  const at = id.indexOf('@')
  return at > 0 ? { seriesId: id.slice(0, at), date: id.slice(at + 1) } : null
}

/** True when a block shown in the calendar belongs to a series (virtual occurrence or materialised instance). */
export function isSeriesMember(block: Block): boolean {
  return block.seriesId !== undefined
}

export function fieldsOf(block: Block): BlockFields {
  const fields: BlockFields = {
    title: block.title,
    kind: block.kind,
    start: block.start,
    end: block.end,
    outdoor: block.outdoor,
    status: block.status,
  }
  if (block.goal !== undefined) fields.goal = block.goal
  if (block.location !== undefined) fields.location = block.location
  if (block.recurrence !== undefined) fields.recurrence = block.recurrence
  if (block.awayFrom !== undefined) fields.awayFrom = block.awayFrom
  if (block.allDay !== undefined) fields.allDay = block.allDay
  if (block.free !== undefined) fields.free = block.free
  return fields
}

/** `base` with the editable fields replaced; unset optional fields are removed, not kept. */
function withFields(base: Block, fields: BlockFields): Block {
  const next: Block = { ...base, ...fields }
  if (fields.goal === undefined) delete next.goal
  if (fields.location === undefined) delete next.location
  if (fields.recurrence === undefined) delete next.recurrence
  if (fields.awayFrom === undefined) delete next.awayFrom
  if (fields.free === undefined) delete next.free
  return next
}

function addException(series: Block, date: string): Block {
  const rule = series.recurrence
  if (!rule || rule.exceptions.includes(date)) return series
  return { ...series, recurrence: { ...rule, exceptions: [...rule.exceptions, date].sort() } }
}

/** Series after an edit of one of its occurrences: same time-of-day/duration change, same day shift. */
function updatedSeries(series: Block, from: Block, fields: BlockFields): Block {
  const dayDelta = daysBetween(dateOf(from.start), dateOf(fields.start))
  const duration = Date.parse(fields.end) - Date.parse(fields.start)
  const first = instantAt(addDays(dateOf(series.start), dayDelta), minutesOf(fields.start))
  const next = withFields(series, {
    ...fields,
    status: series.status,
    start: formatIso(first),
    end: formatIso(first + duration),
    ...(fields.recurrence !== undefined ? {} : series.recurrence ? { recurrence: series.recurrence } : {}),
  })
  const rule = next.recurrence
  if (rule?.byWeekday && dayDelta !== 0 && fields.recurrence === undefined) {
    next.recurrence = { ...rule, byWeekday: rule.byWeekday.map((w) => ((((w - 1 + dayDelta) % 7) + 7) % 7) + 1).sort((a, b) => a - b) }
  }
  return next
}

export interface EditArgs {
  /** The block as shown (a virtual occurrence, a materialised instance or a plain block). */
  target: Block
  /** The series block when `target` belongs to one. */
  series: Block | undefined
  fields: BlockFields
  scope: Scope
  newId: () => string
}

/** Entity writes for editing, moving or changing the status of a block. */
export function planEdit({ target, series, fields, scope, newId }: EditArgs): EditPlan {
  if (!isSeriesMember(target) || !series) return { put: [withFields(target, fields)], remove: [] }

  const occurrence = parseOccurrenceId(target.id)
  if (scope === 'series') {
    const put = [updatedSeries(series, target, fields)]
    if (!occurrence) put.push(withFields(target, fields))
    return { put, remove: [] }
  }

  if (!occurrence) return { put: [withFields(target, fields)], remove: [] }

  // "This one" on a virtual occurrence: materialise an instance of the series.
  const own: BlockFields = { ...fields }
  delete own.recurrence
  const instance = withFields({ ...series, id: newId(), seriesId: series.id }, own)
  const put = [instance]
  if (dateOf(fields.start) !== occurrence.date) put.push(addException(series, occurrence.date))
  return { put, remove: [] }
}

export interface DeleteArgs {
  target: Block
  series: Block | undefined
  scope: Scope
}

/** Entity writes for deleting a block or one/all occurrences of a series. */
export function planDelete({ target, series, scope }: DeleteArgs): EditPlan {
  if (!isSeriesMember(target) || !series) return { put: [], remove: [target.id] }
  const occurrence = parseOccurrenceId(target.id)
  if (scope === 'series') return { put: [], remove: occurrence ? [series.id] : [series.id, target.id] }
  const date = occurrence ? occurrence.date : dateOf(target.start)
  const put = addException(series, date) === series ? [] : [addException(series, date)]
  return { put, remove: occurrence ? [] : [target.id] }
}
