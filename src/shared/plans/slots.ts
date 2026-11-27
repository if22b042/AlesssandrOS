/** Free-slot finder (FR-ORA-31/32): free windows between concrete blocks and constraints, shaped by learned preferences. */
import type { Block, Constraint } from '../types'
import { addDays, formatIso, instantAt, parseHm, weekdayOf } from './clock'
import { asString, isObject } from './json'

export type PlanKindKey = 'study' | 'training'

/** Structured scheduling preferences, extracted from schedule feedback (e.g. "no runs before 08:00"). */
export interface PlanPrefs {
  noStartBefore: Partial<Record<PlanKindKey, string>>
  noEndAfter: Partial<Record<PlanKindKey, string>>
  avoidWeekdays: Partial<Record<PlanKindKey, number[]>>
}

export const EMPTY_PREFS: PlanPrefs = { noStartBefore: {}, noEndAfter: {}, avoidWeekdays: {} }

const KINDS: readonly PlanKindKey[] = ['study', 'training']

/** Validates unknown JSON into preferences; anything malformed is dropped. */
export function parsePrefs(json: unknown): PlanPrefs {
  const out: PlanPrefs = { noStartBefore: {}, noEndAfter: {}, avoidWeekdays: {} }
  if (!isObject(json)) return out
  for (const kind of KINDS) {
    const before = isObject(json['noStartBefore']) ? asString(json['noStartBefore'][kind], 5) : undefined
    if (before !== undefined && parseHm(before) !== null) out.noStartBefore[kind] = before
    const after = isObject(json['noEndAfter']) ? asString(json['noEndAfter'][kind], 5) : undefined
    if (after !== undefined && parseHm(after) !== null) out.noEndAfter[kind] = after
    const days = isObject(json['avoidWeekdays']) ? json['avoidWeekdays'][kind] : undefined
    if (Array.isArray(days)) {
      const valid = [...new Set(days.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 7))].sort()
      if (valid.length > 0 && valid.length < 7) out.avoidWeekdays[kind] = valid
    }
  }
  return out
}

export interface Slot {
  /** ISO with Vienna offset. */
  start: string
  end: string
  startMs: number
  endMs: number
  minutes: number
}

export interface SlotQuery {
  /** Inclusive Vienna dates. */
  from: string
  to: string
  /** Concrete blocks (recurring series already expanded). Cancelled ones are ignored. */
  blocks: Pick<Block, 'start' | 'end' | 'status' | 'free'>[]
  constraints: Constraint[]
  prefs: PlanPrefs
  kind: PlanKindKey
  /** Slots shorter than this are dropped. Default 30. */
  minMinutes?: number
  /** Planning day window, default 07:00 to 22:00. */
  dayStart?: string
  dayEnd?: string
  /** Nothing before this instant (ms). */
  notBeforeMs?: number
  /** Gap kept free around every block, minutes. Default 0. */
  bufferMin?: number
}

interface Interval {
  start: number
  end: number
}

function busyIntervals(q: SlotQuery): Interval[] {
  const buffer = (q.bufferMin ?? 0) * 60_000
  const busy: Interval[] = []
  for (const b of q.blocks) {
    if (b.status === 'cancelled' || b.free === true) continue
    const start = Date.parse(b.start)
    const end = Date.parse(b.end)
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) continue
    busy.push({ start: start - buffer, end: end + buffer })
  }
  // A wrapping window (sleep 23:00-07:00) starts on the day before it ends: expand one day each side.
  for (let d = addDays(q.from, -1); d <= addDays(q.to, 1); d = addDays(d, 1)) {
    for (const c of q.constraints) {
      if (!c.weekdays.includes(weekdayOf(d))) continue
      const s = parseHm(c.startTime)
      const e = parseHm(c.endTime)
      if (s === null || e === null) continue
      busy.push({ start: instantAt(d, s), end: instantAt(e <= s ? addDays(d, 1) : d, e) })
    }
  }
  return busy.sort((a, b) => a.start - b.start)
}

/** Free windows of at least `minMinutes` between `from` and `to` (inclusive Vienna dates), oldest first. DST-safe. */
export function freeSlots(q: SlotQuery): Slot[] {
  const minMs = (q.minMinutes ?? 30) * 60_000
  const dayStart = parseHm(q.dayStart ?? '07:00') ?? 7 * 60
  const dayEnd = parseHm(q.dayEnd ?? '22:00') ?? 22 * 60
  const prefStart = parseHm(q.prefs.noStartBefore[q.kind])
  const prefEnd = parseHm(q.prefs.noEndAfter[q.kind])
  const avoid = new Set(q.prefs.avoidWeekdays[q.kind] ?? [])
  const busy = busyIntervals(q)
  const slots: Slot[] = []

  for (let date = q.from; date <= q.to; date = addDays(date, 1)) {
    if (avoid.has(weekdayOf(date))) continue
    const open = Math.max(dayStart, prefStart ?? 0)
    const close = Math.min(dayEnd, prefEnd ?? 24 * 60)
    if (close <= open) continue
    let cursor = Math.max(instantAt(date, open), q.notBeforeMs ?? Number.NEGATIVE_INFINITY)
    const limit = instantAt(date, close)
    const emit = (end: number): void => {
      if (end - cursor >= minMs) {
        slots.push({ start: formatIso(cursor), end: formatIso(end), startMs: cursor, endMs: end, minutes: Math.round((end - cursor) / 60_000) })
      }
    }
    for (const b of busy) {
      if (b.end <= cursor) continue
      if (b.start >= limit) break
      emit(Math.min(b.start, limit))
      cursor = Math.max(cursor, b.end)
      if (cursor >= limit) break
    }
    if (cursor < limit) emit(limit)
  }
  return slots
}

/** True when [startMs, endMs) lies inside one of the slots. */
export function fitsInSlots(slots: readonly Slot[], startMs: number, endMs: number): boolean {
  return slots.some((s) => s.startMs <= startMs && endMs <= s.endMs)
}

/** Removes [startMs, endMs) from the slots (after placing a session), dropping remainders under `minMinutes`. */
export function takeFromSlots(slots: readonly Slot[], startMs: number, endMs: number, minMinutes = 30): Slot[] {
  const out: Slot[] = []
  const mk = (a: number, b: number): void => {
    if ((b - a) / 60_000 >= minMinutes) out.push({ start: formatIso(a), end: formatIso(b), startMs: a, endMs: b, minutes: Math.round((b - a) / 60_000) })
  }
  for (const s of slots) {
    if (endMs <= s.startMs || startMs >= s.endMs) {
      out.push(s)
      continue
    }
    mk(s.startMs, Math.min(startMs, s.endMs))
    mk(Math.max(endMs, s.startMs), s.endMs)
  }
  return out.sort((a, b) => a.startMs - b.startMs)
}
