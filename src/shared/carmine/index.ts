/** Owner: C1. Pure workout progress functions; no I/O, no Date.now(). */
import { isoWeek } from '../time'
import type { LiftSet, RunSplit, Workout } from '../types'

const TIME_ZONE = 'Europe/Vienna'

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export interface BestSet {
  date: string
  reps: number
  weightKg: number
}

export interface Best1rm {
  date: string
  value: number
}

export interface LiftSession {
  date: string
  topSetKg: number
  volumeKg: number
  est1rm: number
}

export interface LiftSummary {
  bestSet: BestSet | null
  best1rm: Best1rm | null
  sessions: LiftSession[]
}

export interface WeeklyVolume {
  isoYear: number
  isoWeek: number
  volumeKg: number
  sets: number
}

export interface RunWorkoutSummary {
  date: string
  distanceKm: number
  durationSec: number
  avgPaceSecPerKm: number
}

export interface WeeklyDistance {
  isoYear: number
  isoWeek: number
  distanceKm: number
}

export interface PacePoint {
  date: string
  paceSecPerKm: number
}

export interface BestEffort {
  distanceKm: number
  durationSec: number
  date: string
  workoutId: string
}

export interface NextSetSuggestion {
  reps: number
  weightKg: number
}

function viennaDate(iso: string): string {
  // en-CA gives YYYY-MM-DD
  return dateFmt.format(new Date(iso))
}

function round05(value: number): number {
  return Math.round(value * 2) / 2
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function normExercise(name: string): string {
  return name.trim().toLowerCase()
}

function isWarmup(set: LiftSet): boolean {
  return set.warmup === true
}

function setVolume(set: LiftSet): number {
  // bodyweight sets count 0 kg
  return set.reps * set.weightKg
}

/** Epley 1RM estimate. reps=1 -> weight itself. Rounded to 0.5 kg. */
export function epley1rm(weightKg: number, reps: number): number {
  if (reps === 1) return round05(weightKg)
  return round05(weightKg * (1 + reps / 30))
}

/** Distinct exercise names (first-seen spelling), sorted alphabetically. */
export function exercises(workouts: Workout[]): string[] {
  const seen = new Map<string, string>()
  for (const w of workouts) {
    if (w.sport !== 'lifting') continue
    for (const set of w.sets) {
      if (isWarmup(set)) continue
      const key = normExercise(set.exercise)
      if (!seen.has(key)) seen.set(key, set.exercise.trim())
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

/** Per-exercise lifting summary across workouts. Warm-up sets excluded. */
export function liftSummary(workouts: Workout[], exercise: string): LiftSummary {
  const target = normExercise(exercise)
  const sessions: LiftSession[] = []
  let bestSet: BestSet | null = null
  let best1rm: Best1rm | null = null

  const lifting = workouts
    .filter((w) => w.sport === 'lifting')
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))

  for (const w of lifting) {
    const sets = w.sets.filter((s) => !isWarmup(s) && normExercise(s.exercise) === target)
    if (sets.length === 0) continue
    const date = viennaDate(w.start)

    let topSetKg = 0
    let volumeKg = 0
    let sessionBest1rm = 0

    for (const set of sets) {
      volumeKg += setVolume(set)
      if (set.weightKg > topSetKg) topSetKg = set.weightKg

      const est = epley1rm(set.weightKg, set.reps)
      if (est > sessionBest1rm) sessionBest1rm = est

      if (
        bestSet === null ||
        set.weightKg > bestSet.weightKg ||
        (set.weightKg === bestSet.weightKg && set.reps > bestSet.reps)
      ) {
        bestSet = { date, reps: set.reps, weightKg: set.weightKg }
      }

      if (best1rm === null || est > best1rm.value) {
        best1rm = { date, value: est }
      }
    }

    sessions.push({
      date,
      topSetKg: round2(topSetKg),
      volumeKg: round2(volumeKg),
      est1rm: sessionBest1rm,
    })
  }

  return { bestSet, best1rm, sessions }
}

/** Weekly volume/sets per ISO week (Vienna). Optional exercise filter. Warm-ups excluded. */
export function weeklyVolume(workouts: Workout[], exercise?: string): WeeklyVolume[] {
  const target = exercise === undefined ? undefined : normExercise(exercise)
  const map = new Map<string, WeeklyVolume>()

  for (const w of workouts) {
    if (w.sport !== 'lifting') continue
    const week = isoWeek(w.start)
    const key = `${week.year}-W${week.week}`
    for (const set of w.sets) {
      if (isWarmup(set)) continue
      if (target !== undefined && normExercise(set.exercise) !== target) continue
      let entry = map.get(key)
      if (!entry) {
        entry = { isoYear: week.year, isoWeek: week.week, volumeKg: 0, sets: 0 }
        map.set(key, entry)
      }
      entry.volumeKg = round2(entry.volumeKg + setVolume(set))
      entry.sets += 1
    }
  }

  return [...map.values()].sort((a, b) => a.isoYear - b.isoYear || a.isoWeek - b.isoWeek)
}

/** Pace in seconds per km. */
export function paceSecPerKm(split: RunSplit): number {
  return split.durationSec / split.distanceKm
}

/** Format pace seconds as M:SS /km. */
export function formatPace(sec: number): string {
  const total = Math.round(sec)
  const min = Math.floor(total / 60)
  const s = total % 60
  return `${min}:${String(s).padStart(2, '0')} /km`
}

/** Per-running-workout summary from splits. */
export function runSummary(workouts: Workout[]): RunWorkoutSummary[] {
  return workouts
    .filter((w) => w.sport === 'running')
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((w) => {
      const distanceKm = w.splits.reduce((sum, s) => sum + s.distanceKm, 0)
      const durationSec = w.splits.reduce((sum, s) => sum + s.durationSec, 0)
      return {
        date: viennaDate(w.start),
        distanceKm: round2(distanceKm),
        durationSec: round2(durationSec),
        avgPaceSecPerKm: distanceKm > 0 ? durationSec / distanceKm : 0,
      }
    })
}

/** Weekly running distance per ISO week (Vienna). */
export function weeklyDistance(workouts: Workout[]): WeeklyDistance[] {
  const map = new Map<string, WeeklyDistance>()
  for (const w of workouts) {
    if (w.sport !== 'running') continue
    const distanceKm = w.splits.reduce((sum, s) => sum + s.distanceKm, 0)
    if (distanceKm <= 0) continue
    const week = isoWeek(w.start)
    const key = `${week.year}-W${week.week}`
    let entry = map.get(key)
    if (!entry) {
      entry = { isoYear: week.year, isoWeek: week.week, distanceKm: 0 }
      map.set(key, entry)
    }
    entry.distanceKm = round2(entry.distanceKm + distanceKm)
  }
  return [...map.values()].sort((a, b) => a.isoYear - b.isoYear || a.isoWeek - b.isoWeek)
}

/** Pace series per split kind, distance-weighted average per workout. Missing kind = steady. */
export function paceByKind(workouts: Workout[]): Record<string, PacePoint[]> {
  const out: Record<string, PacePoint[]> = {}

  const running = workouts
    .filter((w) => w.sport === 'running')
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))

  for (const w of running) {
    const date = viennaDate(w.start)
    const byKind = new Map<string, { dist: number; dur: number }>()
    for (const split of w.splits) {
      const kind = split.kind ?? 'steady'
      let agg = byKind.get(kind)
      if (!agg) {
        agg = { dist: 0, dur: 0 }
        byKind.set(kind, agg)
      }
      agg.dist += split.distanceKm
      agg.dur += split.durationSec
    }
    for (const [kind, agg] of byKind) {
      if (agg.dist <= 0) continue
      const point: PacePoint = { date, paceSecPerKm: agg.dur / agg.dist }
      const arr = out[kind]
      if (arr) arr.push(point)
      else out[kind] = [point]
    }
  }

  return out
}

const EFFORT_TARGETS = [1, 5, 10, 21.0975] as const
export type EffortTarget = (typeof EFFORT_TARGETS)[number]

/** Fastest time for 1/5/10/21.0975 km from consecutive splits within one workout. */
export function bestEfforts(workouts: Workout[]): Partial<Record<EffortTarget, BestEffort>> {
  const result: Partial<Record<EffortTarget, BestEffort>> = {}

  for (const w of workouts) {
    if (w.sport !== 'running') continue
    const date = viennaDate(w.start)
    const splits = w.splits
    if (splits.length === 0) continue

    for (const target of EFFORT_TARGETS) {
      const best = fastestWindow(splits, target)
      if (best === null) continue
      const prev = result[target]
      const time = round2(best)
      // Faster wins; on a tie the earlier date wins regardless of input order.
      if (!prev || time < prev.durationSec || (time === prev.durationSec && date < prev.date)) {
        result[target] = { distanceKm: target, durationSec: time, date, workoutId: w.id }
      }
    }
  }

  return result
}

function fastestWindow(splits: RunSplit[], targetKm: number): number | null {
  // Check all consecutive windows; split counts are small and correctness matters.
  let best: number | null = null
  for (let start = 0; start < splits.length; start++) {
    let dist = 0
    let dur = 0
    for (let end = start; end < splits.length; end++) {
      const s = splits[end]
      if (!s) continue
      dist += s.distanceKm
      dur += s.durationSec
      // Tolerance: 100 x 0.1 km sums to 9.99999999999998 in floating point.
      if (dist >= targetKm - 1e-9) {
        const distBeforeEnd = dist - s.distanceKm
        const need = targetKm - distBeforeEnd
        const time =
          need <= 0 ? dur - s.durationSec : dur - s.durationSec + (s.durationSec * need) / s.distanceKm
        if (best === null || time < best) best = time
        break
      }
    }
  }
  return best
}

/**
 * Suggest the next session for one exercise from the last session's sets.
 * Based on the top (heaviest) work set: if every work set at that weight reached the top set's reps at RPE <= 8
 * (or no RPE), suggest the same reps at +2.5 kg; otherwise repeat. No work sets (warm-ups only) -> no suggestion.
 */
export function nextSetSuggestion(lastSets: LiftSet[]): NextSetSuggestion {
  const work = lastSets.filter((s) => !isWarmup(s))
  if (work.length === 0) return { reps: 0, weightKg: 0 }
  const weightKg = Math.max(...work.map((s) => s.weightKg))
  const atTop = work.filter((s) => s.weightKg === weightKg)
  const reps = Math.max(...atTop.map((s) => s.reps))
  const allReached = atTop.every((s) => s.reps >= reps && (s.rpe === undefined || s.rpe <= 8))
  if (allReached) return { reps, weightKg: round2(weightKg + 2.5) }
  return { reps, weightKg }
}
