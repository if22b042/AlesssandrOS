/** Pure logic of the study guide (Umberto step 4): study-time idle rule, grade position, hours and ranking. */
import { GRADE_THRESHOLDS } from './practice'

export const IDLE_CUTOFF_MS = 180_000

/** A minute counts only while the study screen is visible and the user did something recently. */
export function shouldCount(nowMs: number, lastInputMs: number, visible: boolean): boolean {
  return visible && nowMs - lastInputMs <= IDLE_CUTOFF_MS
}

export type StudySurface = 'reader' | 'practice' | 'quiz' | 'mock' | 'teach' | 'review'

export type ResultStatus = 'known' | 'guess' | 'untold'
export const RESULT_STATUS_LABELS: Record<ResultStatus, string> = { known: 'Known', guess: 'My guess', untold: 'Not told yet' }

export interface GradeComponent {
  id: string
  name: string
  /** Percent of the course grade. */
  weight: number
  result?: { percent: number; status: ResultStatus }
  /** The part still ahead: its result is ignored. */
  final?: boolean
}
export interface GradeSetup {
  components: GradeComponent[]
  thresholds: number[]
}
export type GradeValue = 1 | 2 | 3 | 4 | 5
export interface GradeNeed {
  grade: GradeValue
  /** Percent needed on what is still ahead. */
  needed: number
  state: 'secured' | 'open' | 'out-of-reach'
}
export interface GradePosition {
  needs: GradeNeed[]
  estimate: boolean
  /** Course percentage still reachable; only when something is not told yet. */
  range: { min: number; max: number } | null
  remainingWeight: number
}

export const defaultGradeSetup = (): GradeSetup => ({ components: [], thresholds: [...GRADE_THRESHOLDS] })

const round = (n: number): number => Math.round(n * 100) / 100

export function gradePosition(setup: GradeSetup, mockPercents: number[] = []): GradePosition {
  const recent = mockPercents.slice(-3)
  const mean = recent.length > 0 ? recent.reduce((a, b) => a + b, 0) / recent.length : null
  const low = mean === null ? 0 : Math.max(0, mean - 10)
  const high = mean === null ? 100 : Math.min(100, mean + 10)

  let sure = 0
  let lo = 0
  let hi = 0
  let used = 0
  let untold = false
  let guessed = false
  for (const c of setup.components) {
    if (c.final || !c.result) continue
    used += c.weight
    if (c.result.status === 'untold') {
      untold = true
      lo += (c.weight * low) / 100
      hi += (c.weight * high) / 100
    } else {
      guessed ||= c.result.status === 'guess'
      sure += (c.weight * c.result.percent) / 100
    }
  }
  const remaining = Math.max(0, 100 - used)
  const need = (target: number, have: number): number => (remaining > 0 ? ((target - have) / remaining) * 100 : have >= target ? 0 : 101)

  // `thresholds` run from the lowest passing grade (4) up to the best (1).
  const needs: GradeNeed[] = ([1, 2, 3, 4] as const).map((grade) => {
    const target = setup.thresholds[4 - grade] ?? 0
    // Secured only if it holds in the worst case, out of reach only if it fails even in the best one.
    if (need(target, sure + lo) <= 0) return { grade, needed: 0, state: 'secured' }
    if (need(target, sure + hi) > 100) return { grade, needed: round(need(target, sure + hi)), state: 'out-of-reach' }
    return { grade, needed: round(Math.min(100, Math.max(0, need(target, sure + (lo + hi) / 2)))), state: 'open' }
  })
  needs.push({ grade: 5, needed: 0, state: 'secured' })
  return {
    needs,
    estimate: untold || guessed,
    range: untold ? { min: round(sure + lo), max: round(Math.min(100, sure + hi + remaining)) } : null,
    remainingWeight: remaining,
  }
}

/** Hours still to put in: at least one, at most four per remaining day. */
export function clampHours(hours: number, daysLeft: number): number {
  const top = Math.max(1, 4 * Math.max(daysLeft, 0))
  return Math.min(top, Math.max(1, Number.isFinite(hours) ? Math.round(hours * 2) / 2 : 1))
}

export type Toughness = 'easy' | 'medium' | 'hard'
export interface GuideExamInput {
  course: string
  toughness: Toughness
  hours: number
  done: number
}

const TOUGH: Record<Toughness, number> = { hard: 0, medium: 1, easy: 2 }

export function rankExams<T extends GuideExamInput>(exams: T[]): T[] {
  return [...exams].sort((a, b) => TOUGH[a.toughness] - TOUGH[b.toughness] || b.hours - b.done - (a.hours - a.done) || a.course.localeCompare(b.course))
}
