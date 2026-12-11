/** Pure data shapes of the plans IPC (type-only imports from the shared IPC contract and the renderer). */
import type { Block } from '../types'

export type PlanKind = 'study' | 'training'

/** One proposed block of a plan preview; becomes a real block (source `plan`) only on apply (BR-01). */
export interface PlanBlockDraft {
  /** Stable inside one plan (`b1`, `b2` ...). */
  id: string
  title: string
  /** ISO 8601 with Vienna offset. */
  start: string
  end: string
  kind: Block['kind']
  goal?: string
  outdoor: boolean
  /** Intensity or page range, shown under the title. */
  note?: string
  revision?: boolean
}

export interface PlanPreviewData {
  planId: string
  kind: PlanKind
  goalId: string
  milestoneId?: string
  status: 'preview' | 'applied' | 'archived'
  blocks: PlanBlockDraft[]
  /** Calm notes: sessions that were dropped and why, a repaired progression. */
  notes: string[]
}

export type PlanPreviewRequest =
  | { kind: 'study'; goalId?: string; milestoneId: string; courseId?: string; guide?: { hours: number; weak: string[]; toughness: string } }
  | { kind: 'training'; goalId: string; raceDate?: string; targetSeconds?: number; distanceKm?: number }

export type PlanPreviewResponse = { ok: true; plan: PlanPreviewData } | { ok: false; message: string; modelAway?: boolean }

export interface PlanApplyResult {
  ok: boolean
  applied: number
  message: string
}

export interface PredictionPoint {
  /** Monday of the week. */
  weekStart: string
  /** Predicted race time at the end of that week; null when there was no usable effort in the 8 weeks before. */
  seconds: number | null
}

export interface RacePrediction {
  goalId: string
  distanceKm: number | null
  targetSeconds: number | null
  /** Latest prediction. */
  seconds: number | null
  /** Effort the latest prediction rests on. */
  basis: { distanceKm: number; durationSec: number; date: string } | null
  series: PredictionPoint[]
  /** Calm reason when there is nothing to predict. */
  note: string | null
}

export type VideoFeedback = 'watched' | 'too-easy' | 'too-hard' | 'not-useful'

export interface VideoView {
  id: string
  goalId: string
  /** Monday of the week the video was picked for. */
  week: string
  title: string
  channel: string
  url: string
  lengthMin?: number
  why: string
  feedback?: VideoFeedback
  /** Picked in an earlier week and still unwatched. */
  carriedOver: boolean
}

export interface VideosRefreshResult {
  created: number
  modelAway: boolean
  message: string
}

export interface QuizCardView {
  id: string
  pdfPath: string
  page: number
  question: string
  answer: string
  choices?: string[]
  due: string
  intervalDays: number
}

export interface QuizSession {
  cards: QuizCardView[]
  dueCount: number
  total: number
}

export interface QuizExam {
  milestoneId: string
  title: string
  date: string
  daysLeft: number
  /** Cards of the matching course that are due before the exam. */
  dueCards: number
}

export interface QuizStats {
  total: number
  due: number
  byPdf: { pdfPath: string; total: number; due: number }[]
  exams: QuizExam[]
}

export interface QuizGenerateResult {
  created: number
  modelAway: boolean
  message: string
}

export interface ReplanResult {
  created: number
  modelAway: boolean
}
