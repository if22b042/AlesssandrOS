/** Predicted race time (FR-ORA-35): Riegel from the best efforts of the last 8 weeks. No model involved. */
import { bestEfforts } from '../carmine'
import type { Workout } from '../types'
import { addDays, viennaDate } from './clock'
import type { PredictionPoint, RacePrediction } from './types'

export const RIEGEL_EXPONENT = 1.06
export const EFFORT_WEEKS = 8

/** T2 = T1 x (D2 / D1)^1.06. */
export function riegel(t1Sec: number, d1Km: number, d2Km: number): number {
  return t1Sec * Math.pow(d2Km / d1Km, RIEGEL_EXPONENT)
}

export interface Effort {
  distanceKm: number
  durationSec: number
  /** Vienna date of the run. */
  date: string
}

const STEADY = new Set(['steady', 'work'])

/** Efforts of one running workout: its fastest 1/5/10/21.1 km windows and, for an even run, the whole run. */
export function effortsOf(workout: Workout): Effort[] {
  if (workout.sport !== 'running' || workout.splits.length === 0) return []
  const date = viennaDate(Date.parse(workout.start))
  const out: Effort[] = []
  for (const e of Object.values(bestEfforts([workout]))) {
    if (e) out.push({ distanceKm: e.distanceKm, durationSec: e.durationSec, date })
  }
  if (workout.splits.every((s) => s.kind === undefined || STEADY.has(s.kind))) {
    const distanceKm = workout.splits.reduce((sum, s) => sum + s.distanceKm, 0)
    const durationSec = workout.splits.reduce((sum, s) => sum + s.durationSec, 0)
    if (distanceKm > 0 && durationSec > 0) out.push({ distanceKm, durationSec, date })
  }
  return out
}

/** Shortest effort that still says something about a race of `targetKm`. */
export const minEffortKm = (targetKm: number): number => Math.max(3, targetKm * 0.2)

/** Best (fastest) Riegel prediction among the efforts; null when no effort is long enough. */
export function predictFromEfforts(efforts: readonly Effort[], targetKm: number): { seconds: number; basis: Effort } | null {
  let best: { seconds: number; basis: Effort } | null = null
  for (const e of efforts) {
    if (e.distanceKm < minEffortKm(targetKm) || e.durationSec <= 0) continue
    const seconds = riegel(e.durationSec, e.distanceKm, targetKm)
    if (best === null || seconds < best.seconds) best = { seconds, basis: e }
  }
  return best
}

/** Prediction as of `asOfDate` (inclusive) from the runs of the 8 weeks before it. */
export function predictAsOf(workouts: readonly Workout[], targetKm: number, asOfDate: string): { seconds: number; basis: Effort } | null {
  const since = addDays(asOfDate, -EFFORT_WEEKS * 7 + 1)
  const efforts = workouts
    .filter((w) => {
      const d = viennaDate(Date.parse(w.start))
      return d >= since && d <= asOfDate
    })
    .flatMap(effortsOf)
  return predictFromEfforts(efforts, targetKm)
}

/** Mondays from `fromWeek` to `toWeek` inclusive. */
export function weekStarts(fromWeek: string, toWeek: string): string[] {
  const out: string[] = []
  for (let d = fromWeek; d <= toWeek; d = addDays(d, 7)) out.push(d)
  return out
}

/** Weekly series for the chart: the prediction at the end of each week (Sunday). */
export function predictionSeries(workouts: readonly Workout[], targetKm: number, weeks: readonly string[], todayDate: string): PredictionPoint[] {
  return weeks.map((weekStart) => {
    const end = addDays(weekStart, 6)
    const asOf = end > todayDate ? todayDate : end
    const p = predictAsOf(workouts, targetKm, asOf)
    return { weekStart, seconds: p ? Math.round(p.seconds) : null }
  })
}

export function buildPrediction(args: {
  goalId: string
  workouts: readonly Workout[]
  distanceKm: number | null
  targetSeconds: number | null
  weeks: readonly string[]
  today: string
}): RacePrediction {
  const { goalId, workouts, distanceKm, targetSeconds, weeks, today } = args
  if (distanceKm === null) {
    return { goalId, distanceKm, targetSeconds, seconds: null, basis: null, series: [], note: 'Enter the race distance to see a prediction.' }
  }
  const series = predictionSeries(workouts, distanceKm, weeks, today)
  const latest = predictAsOf(workouts, distanceKm, today)
  return {
    goalId,
    distanceKm,
    targetSeconds,
    seconds: latest ? Math.round(latest.seconds) : null,
    basis: latest ? { distanceKm: round2(latest.basis.distanceKm), durationSec: Math.round(latest.basis.durationSec), date: latest.basis.date } : null,
    series,
    note: latest ? null : 'No run of the last 8 weeks is long enough to predict from yet.',
  }
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/** "1:45:00", "45:30", "6300" or a number of seconds -> seconds; null when it is not a time. */
export function parseTargetSeconds(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text) > 0 ? Number(text) : null
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(text)
  if (!m) return null
  const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
  return seconds > 0 ? seconds : null
}

/** Race distance from a goal title ("Half marathon 2027", "Vienna 10k"); null when it names none. */
export function distanceFromTitle(title: string): number | null {
  const t = title.toLowerCase()
  if (/half[\s-]*marathon|mezza|halbmarathon/.test(t)) return 21.0975
  if (/\bmarathon\b|maratona/.test(t)) return 42.195
  const km = /(\d+(?:[.,]\d+)?)\s*(?:k\b|km\b)/.exec(t)
  if (km) {
    const n = Number(km[1]?.replace(',', '.'))
    if (n >= 1 && n <= 100) return n
  }
  return null
}

/** "1:45:12" / "52:03" for a number of seconds. */
export function formatDuration(totalSec: number): string {
  const s = Math.round(totalSec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}
