/** SM-2-like spaced repetition (FR-UMB-11). Pure: dates are Vienna `YYYY-MM-DD` strings passed in. */
import { addDays } from './clock'

export interface ReviewEntry {
  /** Vienna date of the review. */
  date: string
  /** 0..5 (SM-2 quality); below 3 counts as forgotten. */
  grade: number
}

export interface CardState {
  ease: number
  intervalDays: number
  /** Vienna date the card is next due. */
  due: string
  history: ReviewEntry[]
}

export const MIN_EASE = 1.3
export const START_EASE = 2.5

/** The four answer buttons of the review screen. */
export const GRADES = { again: 1, hard: 3, good: 4, easy: 5 } as const

/** Consecutive remembered answers at the end of the history. */
export function streak(history: readonly ReviewEntry[]): number {
  let n = 0
  for (let i = history.length - 1; i >= 0 && (history[i]?.grade ?? 0) >= 3; i--) n++
  return n
}

export function newCardState(today: string): CardState {
  return { ease: START_EASE, intervalDays: 0, due: today, history: [] }
}

/** Next state after answering with `grade` (0..5) on `today`. */
export function review(card: CardState, grade: number, today: string): CardState {
  const q = Math.min(5, Math.max(0, Math.round(grade)))
  const reps = streak(card.history)
  let intervalDays: number
  if (q < 3) intervalDays = 1
  else if (reps === 0) intervalDays = 1
  else if (reps === 1) intervalDays = 6
  else intervalDays = Math.max(card.intervalDays + 1, Math.round(card.intervalDays * card.ease))
  const ease = Math.max(MIN_EASE, Math.round((card.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))) * 100) / 100)
  return { ease, intervalDays, due: addDays(today, intervalDays), history: [...card.history, { date: today, grade: q }].slice(-30) }
}

export const isDue = (card: Pick<CardState, 'due'>, today: string): boolean => card.due <= today

/** Pulls the due date in so a card is seen at least once before `examDate` (the day before at the latest). */
export function capToExam(due: string, examDate: string): string {
  const last = addDays(examDate, -1)
  return due > last ? last : due
}
