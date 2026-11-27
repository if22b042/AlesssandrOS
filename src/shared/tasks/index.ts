/**
 * Recurring tasks and task groups (FR-ORA-19..21). Pure: blocks and tasks in, statuses out.
 * A block with `awayFrom: ['Home']` freezes every task of group Home while it runs: the countdown stops, so the
 * due moment moves later by the away time. Start is inclusive, end exclusive.
 */
import { concreteBlocks } from '../rituals'
import { countdown, nextDue, type Countdown } from '../time'
import type { Block, RecurringTask } from '../types'

export const NO_GROUP = 'No group'

const DAY_MS = 86_400_000
/** How far past the plain due moment away blocks are looked up (a trip that long is out of scope). */
const HORIZON_DAYS = 400

/** A merged stretch of away time, in epoch milliseconds: [start, end). */
export interface AwayWindow {
  start: number
  end: number
}

export type TaskState = 'frozen' | 'due' | 'waiting'

export interface TaskStatus {
  state: TaskState
  /** Effective due moment (ISO with Vienna offset): the plain due moment pushed later by away time. */
  due: string
  /** Time from now to `due`; when frozen, from the end of the away block (the time left once it resumes). */
  countdown: Countdown
  /** Frozen only: when the current away block ends (ISO with Vienna offset). */
  awayUntil?: string
}

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' })
const offsetFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
})

const viennaDate = (ms: number): string => dateFmt.format(new Date(ms))

/** ISO 8601 with the Europe/Vienna offset for an instant. */
export function isoVienna(ms: number): string {
  const parts = offsetFmt.formatToParts(new Date(Math.floor(ms / 1000) * 1000))
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '00'
  const zone = get('timeZoneName')
  const offset = zone === 'GMT' ? '+00:00' : zone.replace('GMT', '')
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${offset}`
}

const sameGroup = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

function windowsBetween(blocks: Block[], group: string, fromMs: number, toMs: number): AwayWindow[] {
  if (!(toMs > fromMs) || group.trim() === '') return []
  const relevant = blocks.filter((b) => b.awayFrom?.some((g) => sameGroup(g, group)))
  if (relevant.length === 0) return []
  // Pad by two days: whole-day bounds select every block that touches the range, then clipping is exact.
  const concrete = concreteBlocks(relevant, viennaDate(fromMs - 2 * DAY_MS), viennaDate(toMs + DAY_MS))
  const spans: AwayWindow[] = []
  for (const block of concrete) {
    if (block.status === 'cancelled' || block.status === 'skipped') continue
    const start = Math.max(Date.parse(block.start), fromMs)
    const end = Math.min(Date.parse(block.end), toMs)
    if (end > start) spans.push({ start, end })
  }
  spans.sort((a, b) => a.start - b.start)
  const merged: AwayWindow[] = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else merged.push({ ...span })
  }
  return merged
}

/** Merged away intervals for `group` inside [from, to]: blocks whose `awayFrom` names it (any case), recurring ones expanded. */
export function awayWindows(blocks: Block[], group: string, from: string, to: string): AwayWindow[] {
  return windowsBetween(blocks, group, Date.parse(from), Date.parse(to))
}

function windowAt(blocks: Block[], group: string, ms: number): AwayWindow | null {
  // Whole merged window around `ms`: look a day either side, widening while the window touches the edge.
  for (let span = DAY_MS; span <= 64 * DAY_MS; span *= 4) {
    const found = windowsBetween(blocks, group, ms - span, ms + span).find((w) => w.start <= ms && ms < w.end)
    if (!found) return null
    if (found.start > ms - span && found.end < ms + span) return found
  }
  return windowsBetween(blocks, group, ms - 64 * DAY_MS, ms + 64 * DAY_MS).find((w) => w.start <= ms && ms < w.end) ?? null
}

/** True while `now` lies inside an away window of the task's group. A task without a group is never frozen. */
export function frozenNow(task: RecurringTask, blocks: Block[], now: string): boolean {
  if (task.group === undefined) return false
  return windowAt(blocks, task.group, Date.parse(now)) !== null
}

/**
 * The plain due moment pushed later by the away time that falls between the last reset and the (shifted) due moment.
 * Extending the due moment can pull in more away time, so the walk goes window by window until the work time left fits.
 */
export function effectiveDue(task: RecurringTask, blocks: Block[], _now?: string): string {
  const plain = nextDue(task)
  if (task.group === undefined) return plain
  const start = Date.parse(task.lastReset)
  const remainingStart = Date.parse(plain) - start
  const windows = windowsBetween(blocks, task.group, start, Date.parse(plain) + HORIZON_DAYS * DAY_MS)
  const finish = (ms: number): string => (ms === Date.parse(plain) ? plain : isoVienna(ms))
  let cursor = start
  let remaining = remainingStart
  for (const w of windows) {
    if (w.end <= cursor) continue
    if (cursor < w.start) {
      const gap = w.start - cursor
      if (remaining <= gap) return finish(cursor + remaining)
      remaining -= gap
    }
    cursor = w.end
  }
  return finish(cursor + remaining)
}

export function taskStatus(task: RecurringTask, blocks: Block[], now: string): TaskStatus {
  const due = effectiveDue(task, blocks, now)
  const nowMs = Date.parse(now)
  const away = task.group === undefined ? null : windowAt(blocks, task.group, nowMs)
  if (away) {
    const until = isoVienna(away.end)
    return { state: 'frozen', due, countdown: countdown(until, due), awayUntil: until }
  }
  const left = countdown(now, due)
  return { state: left.due ? 'due' : 'waiting', due, countdown: left }
}

/** Distinct groups, sorted by name (first-seen spelling kept); "No group" last when some task has none. */
export function groupsOf(tasks: readonly RecurringTask[]): string[] {
  const seen = new Map<string, string>()
  let ungrouped = false
  for (const task of tasks) {
    if (task.group === undefined || task.group.trim() === '') ungrouped = true
    else if (!seen.has(task.group.trim().toLowerCase())) seen.set(task.group.trim().toLowerCase(), task.group.trim())
  }
  const named = [...seen.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
  return ungrouped ? [...named, NO_GROUP] : named
}

/** The group a task is listed under (`NO_GROUP` when it has none). */
export function groupLabel(task: RecurringTask, groups: readonly string[]): string {
  if (task.group === undefined || task.group.trim() === '') return NO_GROUP
  return groups.find((g) => sameGroup(g, task.group ?? '')) ?? task.group
}

/** Block status values that mean the task was done (resets its countdown). */
export function isDoneStatus(status: Block['status']): boolean {
  return status === 'done' || status === 'auto-done'
}
