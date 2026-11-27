/** Owner: B7a. Pure ritual/evidence logic; no I/O, no Date.now(), no private data. */
import { expandRecurrence } from '../time'
import type { Block, BlockStatus, Workout } from '../types'

// ---- Types ---------------------------------------------------------------------------------------

/** Shape of a Tito sample, redefined here so this bundle never imports from `src/tito`. */
export interface ActivitySegment {
  process: string
  title: string
  /** ISO 8601 with offset. */
  start: string
  /** ISO 8601 with offset. */
  end: string
  idle: boolean
}

export interface EvidenceRule {
  processes: string[]
  titleIncludes: string[]
}

export type EvidenceRules = Record<Block['kind'], EvidenceRule>

/** `'none'` means "no evidence found"; it is never persisted as a block status. */
export type EvidenceStatus = BlockStatus | 'none'

export type StatusOf = (block: Block) => EvidenceStatus

/** A status may carry the on-plan minutes needed to score a `partly` block. */
export interface EvidenceDetail {
  status: EvidenceStatus
  onPlanMinutes?: number
}

export type StatusValue = EvidenceStatus | EvidenceDetail

/** Statuses can be supplied as a function, an id-keyed record, a Map, or a parallel array. */
export type StatusLookup =
  | ((block: Block) => StatusValue)
  | Record<string, StatusValue>
  | Map<string, StatusValue>
  | StatusValue[]

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const TRAINING_WINDOW_MS = 90 * MINUTE_MS
const EXE_SUFFIX = /\.exe$/i
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const TIME_ZONE = 'Europe/Vienna'

const viennaDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function ms(iso: string): number {
  return Date.parse(iso)
}

/** Vienna local date (YYYY-MM-DD) of an ISO date or date-time; DST-safe. */
function viennaDate(value: string): string {
  return DATE_ONLY.test(value) ? value.slice(0, 10) : viennaDateFmt.format(new Date(value))
}

/** Whole calendar days between two dates, independent of DST. */
function dayDiff(later: string, earlier: string): number {
  return Math.round((ms(`${later}T00:00:00Z`) - ms(`${earlier}T00:00:00Z`)) / DAY_MS)
}

function dayMs(date: string): number {
  return ms(`${date}T00:00:00Z`)
}

/**
 * True when a block's [start, end] interval intersects the (closed) window.
 * Date-only bounds denote the whole Vienna calendar day.
 */
function overlapsWindow(block: Block, from: string, to: string): boolean {
  if (DATE_ONLY.test(from) && DATE_ONLY.test(to)) {
    const fromDay = viennaDate(from)
    const toDay = viennaDate(to)
    return viennaDate(block.start) <= toDay && viennaDate(block.end) >= fromDay
  }
  return ms(block.start) <= ms(to) && ms(block.end) >= ms(from)
}

/**
 * Expand recurring series into concrete occurrence blocks for a window.
 * Non-recurring blocks keep their identity; a materialised instance (same
 * `seriesId` and local start date) replaces the virtual occurrence.
 */
export function concreteBlocks(blocks: Block[], from: string, to: string): Block[] {
  const materialised = new Set<string>()
  for (const block of blocks) {
    if (!block.recurrence && block.seriesId) {
      materialised.add(`${block.seriesId}|${viennaDate(block.start)}`)
    }
  }

  const concrete: Block[] = []
  for (const block of blocks) {
    if (!block.recurrence) {
      if (overlapsWindow(block, from, to)) concrete.push(block)
      continue
    }
    for (const occurrence of expandRecurrence(block, from, to)) {
      const date = viennaDate(occurrence.start)
      if (materialised.has(`${block.id}|${date}`)) continue
      const expanded: Block = {
        ...block,
        id: `${block.id}@${date}`,
        start: occurrence.start,
        end: occurrence.end,
        seriesId: block.id,
      }
      delete expanded.recurrence
      concrete.push(expanded)
    }
  }
  return concrete
}

/** Lowercase, trimmed, without a trailing `.exe`. */
export function normaliseProcess(process: string): string {
  return process.trim().replace(EXE_SUFFIX, '').toLowerCase()
}

function noRules(): EvidenceRule {
  return { processes: [], titleIncludes: [] }
}

/** Default rules plus the supplied game process names (empty for `DEFAULT_EVIDENCE_RULES`). */
export function makeEvidenceRules(gameProcesses: string[] = []): EvidenceRules {
  return {
    study: {
      processes: ['AcroRd32', 'Acrobat', 'SumatraPDF', 'AlessandrOS', 'electron'],
      titleIncludes: ['moodle', '.pdf'],
    },
    project: {
      processes: ['Code', 'WindowsTerminal', 'idea64'],
      titleIncludes: ['localhost'],
    },
    game: { processes: [...gameProcesses], titleIncludes: [] },
    lecture: noRules(),
    appointment: noRules(),
    other: noRules(),
    training: noRules(),
  }
}

export const DEFAULT_EVIDENCE_RULES: EvidenceRules = makeEvidenceRules()

/** Process names compare exactly (case/`.exe` insensitive); title patterns are substrings. */
function matchesRule(segment: ActivitySegment, rule: EvidenceRule | undefined): boolean {
  if (!rule) return false
  const process = normaliseProcess(segment.process)
  if (rule.processes.some((name) => normaliseProcess(name) === process)) return true
  const title = segment.title.toLowerCase()
  return rule.titleIncludes.some((pattern) => {
    const needle = pattern.toLowerCase()
    return needle.length > 0 && title.includes(needle)
  })
}

// ---- Evidence (FR-TIT-09, FR-CAR-08) ---------------------------------------------------------------

/** Non-idle, matching minutes of `segments` inside the block window. */
export function onPlanMinutes(
  block: Block,
  segments: ActivitySegment[],
  rules: EvidenceRules = DEFAULT_EVIDENCE_RULES,
): number {
  const from = ms(block.start)
  const to = ms(block.end)
  if (!(to > from)) return 0
  const rule = rules[block.kind]
  if (!rule) return 0

  let minutes = 0
  for (const segment of segments) {
    if (segment.idle) continue
    const overlapStart = Math.max(from, ms(segment.start))
    const overlapEnd = Math.min(to, ms(segment.end))
    if (overlapEnd <= overlapStart) continue
    if (!matchesRule(segment, rule)) continue
    minutes += (overlapEnd - overlapStart) / MINUTE_MS
  }
  return minutes
}

/** Evidence derived from activity (and, for training, from a logged workout). */
export function evidenceStatus(
  block: Block,
  segments: ActivitySegment[],
  workouts: Workout[],
  rules: EvidenceRules = DEFAULT_EVIDENCE_RULES,
): EvidenceStatus {
  if (block.status === 'done' || block.status === 'skipped' || block.status === 'cancelled') {
    return block.status
  }

  const start = ms(block.start)
  const durationMin = (ms(block.end) - start) / MINUTE_MS

  if (block.kind === 'training') {
    const logged = workouts.some(
      (workout) =>
        (workout.blockId !== undefined && workout.blockId === block.id) ||
        Math.abs(ms(workout.start) - start) <= TRAINING_WINDOW_MS,
    )
    if (logged) return 'auto-done'
  }

  if (durationMin <= 0) return 'none'
  const onPlan = onPlanMinutes(block, segments, rules)
  // Epsilon keeps exact 60 % / 20 % boundaries stable despite floating-point division.
  if (onPlan + 1e-9 >= durationMin * 0.6) return 'auto-done'
  if (onPlan + 1e-9 >= durationMin * 0.2) return 'partly'
  return 'none'
}

// ---- Missed blocks and day totals (FR-ORA-12) -----------------------------------------------------

/** Unfulfilled planned blocks that ended in the last 7 days, oldest first. */
export function missedBlocks(blocks: Block[], now: string, statusOf: StatusOf): Block[] {
  const nowMs = ms(now)
  const earliest = nowMs - 7 * DAY_MS
  const from = new Date(earliest).toISOString()
  return concreteBlocks(blocks, from, now)
    .filter((block) => {
      if (block.status !== 'planned' || block.allDay === true) return false
      const end = ms(block.end)
      return end <= nowMs && end >= earliest && statusOf(block) === 'none'
    })
    .sort((a, b) => ms(a.start) - ms(b.start))
}

function detailFor(lookup: StatusLookup, block: Block, index: number): EvidenceDetail {
  const value =
    typeof lookup === 'function'
      ? lookup(block)
      : Array.isArray(lookup)
        ? lookup[index]
        : lookup instanceof Map
          ? lookup.get(block.id)
          : lookup[block.id]
  return typeof value === 'string' ? { status: value } : (value ?? { status: 'none' })
}

export interface DayTotals {
  date: string
  plannedMinutes: number
  doneMinutes: number
  byStatus: Record<EvidenceStatus, string[]>
}

const ALL_STATUSES: EvidenceStatus[] = [
  'planned',
  'done',
  'auto-done',
  'partly',
  'skipped',
  'missed',
  'cancelled',
  'none',
]

/** Planned vs. done minutes for one Vienna date, with block ids grouped by status. */
export function dayTotals(blocks: Block[], statuses: StatusLookup, date: string): DayTotals {
  const target = viennaDate(date)
  const byStatus = {} as Record<EvidenceStatus, string[]>
  for (const status of ALL_STATUSES) byStatus[status] = []

  let plannedMinutes = 0
  let doneMinutes = 0
  concreteBlocks(blocks, date, date).forEach((block, index) => {
    if (viennaDate(block.start) !== target || block.allDay === true) return
    const duration = Math.max(0, (ms(block.end) - ms(block.start)) / MINUTE_MS)
    plannedMinutes += duration
    const { status, onPlanMinutes: onPlan } = detailFor(statuses, block, index)
    byStatus[status]!.push(block.id)
    if (status === 'done' || status === 'auto-done') doneMinutes += duration
    else if (status === 'partly') doneMinutes += Math.min(duration, Math.max(0, onPlan ?? 0))
  })

  return { date: target, plannedMinutes, doneMinutes, byStatus }
}

// ---- Time sinks (FR-AL-02) -----------------------------------------------------------------------

export interface TimeSink {
  /** Grouping key: process, or `process:site` for a known site in a browser. */
  key: string
  process: string
  site?: string
  minutes: number
}

const BROWSER_TOKENS = [
  'chrome',
  'msedge',
  'edge',
  'firefox',
  'opera',
  'brave',
  'vivaldi',
  'safari',
  'chromium',
  'browser',
  'iexplore',
]
/** Site tokens matched as whole tokens: letters/digits/hyphen count as word characters. */
const SITE_PATTERNS: readonly { site: string; pattern: RegExp }[] = [
  { site: 'youtube', pattern: /(^|[^a-z0-9-])youtube($|[^a-z0-9-])/i },
  { site: 'instagram', pattern: /(^|[^a-z0-9-])instagram($|[^a-z0-9-])/i },
  { site: 'reddit', pattern: /(^|[^a-z0-9-])reddit($|[^a-z0-9-])/i },
  { site: 'netflix', pattern: /(^|[^a-z0-9-])netflix($|[^a-z0-9-])/i },
  { site: 'twitch', pattern: /(^|[^a-z0-9-])twitch($|[^a-z0-9-])/i },
  { site: 'x.com', pattern: /(^|[^a-z0-9-])x\.com($|[^a-z0-9-])/i },
]

function sinkIdentity(segment: ActivitySegment): Pick<TimeSink, 'key' | 'process' | 'site'> {
  const process = normaliseProcess(segment.process)
  const title = segment.title.toLowerCase()
  if (BROWSER_TOKENS.some((token) => process.includes(token))) {
    const site = SITE_PATTERNS.find(({ pattern }) => pattern.test(title))?.site
    if (site) return { key: `${process}:${site}`, process, site }
  }
  return { key: process, process }
}

/** Top-N off-plan activity during the date's blocks, grouped by process (or browser site). */
export function timeSinks(
  segments: ActivitySegment[],
  blocks: Block[],
  date: string,
  top = 3,
  rules: EvidenceRules = DEFAULT_EVIDENCE_RULES,
): TimeSink[] {
  const target = viennaDate(date)
  const scheduled = concreteBlocks(blocks, date, date).filter(
    (block) => viennaDate(block.start) === target && ms(block.end) > ms(block.start),
  )
  if (scheduled.length === 0) return []

  // Split at every relevant boundary so overlapping blocks never double-count a minute.
  const bounds = new Set<number>()
  for (const block of scheduled) {
    bounds.add(ms(block.start))
    bounds.add(ms(block.end))
  }
  for (const segment of segments) {
    if (segment.idle) continue
    bounds.add(ms(segment.start))
    bounds.add(ms(segment.end))
  }
  const points = [...bounds].sort((a, b) => a - b)

  const windows: { from: number; to: number; blocks: Block[] }[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!
    const to = points[i + 1]!
    const covering = scheduled.filter((block) => ms(block.start) <= from && ms(block.end) >= to)
    if (covering.length === 0) continue
    const last = windows[windows.length - 1]
    if (last && last.to === from && last.blocks.length === covering.length &&
        last.blocks.every((block, j) => block.id === covering[j]?.id)) {
      last.to = to
    } else {
      windows.push({ from, to, blocks: covering })
    }
  }

  const totals = new Map<string, TimeSink>()
  for (const segment of segments) {
    if (segment.idle) continue
    for (const window of windows) {
      const from = Math.max(ms(segment.start), window.from)
      const to = Math.min(ms(segment.end), window.to)
      if (to <= from) continue
      if (window.blocks.some((block) => matchesRule(segment, rules[block.kind]))) continue
      const identity = sinkIdentity(segment)
      const entry = totals.get(identity.key) ?? { ...identity, minutes: 0 }
      entry.minutes += (to - from) / MINUTE_MS
      totals.set(identity.key, entry)
    }
  }

  return [...totals.values()]
    .sort((a, b) => b.minutes - a.minutes || a.key.localeCompare(b.key))
    .slice(0, Math.max(0, top))
}

// ---- Ritual mode, consistency and celebrations (FR-AL-30, FR-AL-34) -------------------------------

export interface RitualModeResult {
  mode: 'catch-up' | 'morning'
  /** Whole Vienna calendar days since the last ritual; 0 on first run. */
  gapDays: number
}

/** A gap of two whole days or more means catch-up; a first run is always morning. */
export function ritualMode(lastRitualDate: string | null | undefined, today: string): RitualModeResult {
  if (!lastRitualDate) return { mode: 'morning', gapDays: 0 }
  const gap = dayDiff(viennaDate(today), viennaDate(lastRitualDate))
  return { mode: gap >= 2 ? 'catch-up' : 'morning', gapDays: Math.max(0, gap) }
}

export interface ConsistencyResult {
  kept: number
  windowDays: number
}

/** Distinct days with a ritual inside the trailing window (today included). Never a streak. */
export function consistency(ritualDates: string[], today: string, windowDays = 14): ConsistencyResult {
  const end = dayMs(viennaDate(today))
  const dates = new Set<string>()
  for (const value of ritualDates) {
    const date = viennaDate(value)
    const offset = (dayMs(date) - end) / DAY_MS
    if (offset >= -(windowDays - 1) && offset <= 0) dates.add(date)
  }
  return { kept: dates.size, windowDays }
}

export interface CelebrationStats {
  /** ISO date (or date-time) of the current day, Vienna local. */
  today: string
  kept: number
  windowDays: number
  achievements: number
  lastCelebrationDate?: string | null
}

export interface CelebrationResult {
  celebrate: boolean
  reason: string
}

/** FNV-1a (32-bit) with a final avalanche mix, mapped into [0, 1). */
function hashUnit(seed: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x7feb352d)
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x846ca68b)
  hash ^= hash >>> 16
  return (hash >>> 0) / 4_294_967_296
}

/** Deterministic per seed; probability grows with consistency and achievements, capped at 0.6. */
export function celebrationDue(stats: CelebrationStats, seed: string): CelebrationResult {
  const ratio = stats.windowDays > 0 ? Math.max(0, Math.min(1, stats.kept / stats.windowDays)) : 0
  const probability = Math.min(
    0.6,
    0.05 + 0.25 * ratio + 0.15 * Math.min(Math.max(0, stats.achievements), 2),
  )

  const last = stats.lastCelebrationDate ? viennaDate(stats.lastCelebrationDate) : null
  if (last && dayDiff(viennaDate(stats.today), last) <= 1) {
    return { celebrate: false, reason: 'celebrated recently' }
  }
  if (hashUnit(seed) >= probability) return { celebrate: false, reason: 'not this moment' }

  const reason =
    stats.achievements > 0
      ? 'goal progress'
      : ratio >= 0.5
        ? 'steady consistency'
        : 'a small win'
  return { celebrate: true, reason }
}

// ---- Catch-up summary (FR-AL-32) ------------------------------------------------------------------

export const NO_GOAL = 'no goal'

export interface CatchUpSummary {
  /** Total missed occurrences (after removing materialised duplicates). */
  total: number
  /** Missed occurrence count per goal (blocks without a goal land under `NO_GOAL`). */
  counts: Record<string, number>
  /** Occurrence count and deduplicated concrete ids per goal. */
  byGoal: Record<string, { count: number; ids: string[] }>
  /** Concrete ids whose goal still has a milestone after `to`: lighter re-plan. */
  relevantIds: string[]
  /** Concrete ids of the remaining missed occurrences: fresh start / archive. */
  otherIds: string[]
}

/** Missed occurrences in a catch-up range, split by whether their goal is still active. */
export function catchUpSummary(
  blocks: Block[],
  statuses: StatusLookup,
  from: string,
  to: string,
  now: string,
  activeGoalIds: string[] = [],
): CatchUpSummary {
  const nowMs = ms(now)
  const fromDay = viennaDate(from)
  const toDay = viennaDate(to)
  const active = new Set(activeGoalIds)
  const counts: Record<string, number> = {}
  const byGoal: Record<string, { count: number; ids: string[] }> = {}
  const relevant = new Set<string>()
  const other = new Set<string>()
  let total = 0

  concreteBlocks(blocks, from, to).forEach((block, index) => {
    if (block.status !== 'planned' || block.allDay === true) return
    if (ms(block.end) > nowMs) return
    if (detailFor(statuses, block, index).status !== 'none') return
    const endDate = viennaDate(block.end)
    if (endDate < fromDay || endDate > toDay) return

    total++
    const goal = block.goal ?? NO_GOAL
    counts[goal] = (counts[goal] ?? 0) + 1
    const entry = (byGoal[goal] ??= { count: 0, ids: [] })
    entry.count++
    if (!entry.ids.includes(block.id)) entry.ids.push(block.id)
    if (block.goal && active.has(block.goal)) relevant.add(block.id)
    else other.add(block.id)
  })

  return {
    total,
    counts,
    byGoal,
    relevantIds: [...relevant],
    otherIds: [...other],
  }
}
