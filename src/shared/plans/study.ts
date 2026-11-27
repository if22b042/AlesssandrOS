/** Study plan logic (FR-ORA-31): parse the model's sessions, validate them against free slots, add spaced revision. */
import { addDays, daysBetween, formatIso, localToIso, viennaDate } from './clock'
import { asString, extractJson, isObject } from './json'
import { fitsInSlots, takeFromSlots, type Slot } from './slots'

export interface StudyDraft {
  start: string
  end: string
  title: string
  pages?: string
  revision?: boolean
}

const isoOrLocal = (v: unknown): string | undefined => {
  const s = asString(v, 40)
  if (s === undefined) return undefined
  const local = localToIso(s)
  if (local !== null) return local
  return Number.isNaN(Date.parse(s)) || !/[Zz]|[+-]\d{2}:\d{2}$/.test(s) ? undefined : s
}

/** `{"sessions":[{"start","end","title","pages"?,"revision"?}]}` -> drafts; malformed items are dropped. */
export function parseStudyDrafts(output: string | undefined, max = 80): StudyDraft[] {
  const json = extractJson(output)
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json['sessions']) ? json['sessions'] : []
  const out: StudyDraft[] = []
  for (const item of list as unknown[]) {
    if (out.length >= max) break
    if (!isObject(item)) continue
    const start = isoOrLocal(item['start'])
    const end = isoOrLocal(item['end'])
    const title = asString(item['title'], 120)
    if (start === undefined || end === undefined || title === undefined) continue
    const pages = asString(item['pages'], 60)
    out.push({ start, end, title, ...(pages ? { pages } : {}), ...(item['revision'] === true ? { revision: true } : {}) })
  }
  return out
}

export interface StudyBounds {
  /** Free slots the plan may use. */
  slots: Slot[]
  /** Exam date: sessions must end before this day starts. */
  examDate: string
  minMinutes?: number
  maxMinutes?: number
  /** Cap on the sum of all sessions. */
  maxTotalMinutes: number
}

export interface StudyValidation {
  accepted: StudyDraft[]
  rejected: { draft: StudyDraft; reason: string }[]
  /** Slots left after the accepted sessions. */
  remaining: Slot[]
}

/** Keeps only sessions inside free slots, before the exam, of sane length, not overlapping, within the total cap. */
export function validateStudySessions(drafts: readonly StudyDraft[], bounds: StudyBounds): StudyValidation {
  const min = bounds.minMinutes ?? 20
  const max = bounds.maxMinutes ?? 240
  const sorted = [...drafts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  const accepted: StudyDraft[] = []
  const rejected: StudyValidation['rejected'] = []
  let remaining = bounds.slots
  let total = 0
  for (const draft of sorted) {
    const start = Date.parse(draft.start)
    const end = Date.parse(draft.end)
    const reject = (reason: string): void => void rejected.push({ draft, reason })
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
      reject('invalid time')
      continue
    }
    const minutes = (end - start) / 60_000
    if (viennaDate(end - 1) >= bounds.examDate) reject('after the exam')
    else if (minutes < min) reject('too short')
    else if (minutes > max) reject('too long')
    else if (!fitsInSlots(remaining, start, end)) reject('outside free time')
    else if (total + minutes > bounds.maxTotalMinutes) reject('over the total limit')
    else {
      accepted.push(draft)
      total += minutes
      remaining = takeFromSlots(remaining, start, end, 15)
    }
  }
  return { accepted, rejected, remaining }
}

export interface RevisionOptions {
  examDate: string
  /** First date a revision may fall on. */
  fromDate: string
  /** Days before the exam to aim at. */
  daysBefore?: readonly number[]
  minutes?: number
  slots: Slot[]
}

/** Spaced revision blocks at fixed distances before the exam, each in the first free slot from its target day on. */
export function spacedRevision(opts: RevisionOptions): { drafts: StudyDraft[]; remaining: Slot[] } {
  const minutes = opts.minutes ?? 45
  const drafts: StudyDraft[] = []
  let remaining = opts.slots
  const used = new Set<string>()
  for (const before of [...(opts.daysBefore ?? [14, 7, 3, 1])].sort((a, b) => b - a)) {
    let target = addDays(opts.examDate, -before)
    if (target < opts.fromDate) target = opts.fromDate
    const slot = remaining.find((s) => {
      const date = viennaDate(s.startMs)
      return date >= target && date < opts.examDate && !used.has(date) && s.minutes >= minutes
    })
    if (!slot) continue
    const end = slot.startMs + minutes * 60_000
    drafts.push({ start: slot.start, end: formatIso(end), title: 'Revision', revision: true })
    used.add(viennaDate(slot.startMs))
    remaining = takeFromSlots(remaining, slot.startMs, end, 15)
  }
  return { drafts, remaining }
}

/** Upper bound for the plan: 20 study hours a week until the exam, at least one week's worth. */
export function maxTotalMinutes(fromDate: string, examDate: string): number {
  const weeks = Math.max(1, Math.ceil(daysBetween(fromDate, examDate) / 7))
  return weeks * 20 * 60
}
