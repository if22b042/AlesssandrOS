/** Pure data shapes of the rituals IPC (type-only imports from the shared IPC contract and the renderer). */

/** Display status of one block in a review; `later` = not over yet. */
export type ReviewStatus = 'done' | 'partly' | 'missed' | 'skipped' | 'later'

export interface ReviewBlock {
  id: string
  title: string
  start: string
  end: string
  kind: string
  goal?: string
  minutes: number
  status: ReviewStatus
  /** Minutes of evidence inside the block (0 when none). */
  onPlanMinutes: number
}

export interface TimeSinkView {
  /** Process, or "site in process"; never a window title. */
  label: string
  minutes: number
}

export interface DayReview {
  date: string
  plannedMinutes: number
  doneMinutes: number
  blocks: ReviewBlock[]
  sinks: TimeSinkView[]
  /** One line from the local model; null when there was nothing to explain or the model was away. */
  reason: string | null
  /** False when Tito has no data for the day (the sinks list is then empty by necessity). */
  hasActivity: boolean
}

export interface RitualMode {
  mode: 'morning' | 'catch-up'
  gapDays: number
  consistency: { kept: number; windowDays: number }
  celebrate: boolean
  celebrateReason: string
  /** Vienna date the answer refers to. */
  today: string
  /** True when the morning/catch-up screen has not been shown yet today and it is past 04:00. */
  openToday: boolean
}

export type RitualMark = 'shown' | 'ritual' | 'celebrated'

export interface SuggestResult {
  /** Newly created suggestions. */
  created: number
  /** True when the local model could not be reached (the cards already stored are unaffected). */
  modelAway: boolean
}

export interface ApplyResult {
  ok: boolean
  message: string
}

export interface CatchUpResult {
  /** Blocks archived as missed. */
  marked: number
  /** Re-plan suggestions created (lighter only). */
  suggested: number
}

export interface WeeklyGoalRow {
  goalId: string | null
  title: string
  colour: string | null
  plannedMinutes: number
  doneMinutes: number
}

export interface WeeklySlip {
  title: string
  missed: number
  goal?: string
}

export interface WeeklyData {
  weekStart: string
  weekEnd: string
  goals: WeeklyGoalRow[]
  totalPlannedMinutes: number
  totalDoneMinutes: number
  slipped: WeeklySlip[]
  consistency: { kept: number; windowDays: number }
  /** Milestones within the next 14 days of the week's end. */
  milestones: { title: string; date: string; goal?: string }[]
}
