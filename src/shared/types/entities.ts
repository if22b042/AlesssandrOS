import { z } from 'zod'
import { colourSchema, isoDateSchema, isoDateTimeSchema, timeOfDaySchema, ulidSchema, weekdaySchema } from './primitives'

/**
 * The only place entity shapes are defined (DR-02). Other bundles import, never redefine.
 * Frontmatter only; the Markdown body travels separately in EntityFile.
 */

/** Fields every entity has (DR-03). `type` is narrowed per entity below. */
const baseShape = {
  id: ulidSchema,
  created: isoDateTimeSchema,
  updated: isoDateTimeSchema,
  device: z.string().min(1),
}

export interface BaseEntity {
  id: string
  type: string
  created: string
  updated: string
  device: string
}

// ---- Recurrence (FR-ORA-03) ----------------------------------------------------------------------

/**
 * `daily` = every `interval` days, `weekly` = every `interval` weeks (on `byWeekday`),
 * `interval` = every `interval` days counted from the first occurrence.
 */
export const recurrenceRuleSchema = z
  .object({
    freq: z.enum(['daily', 'weekly', 'interval']),
    interval: z.number().int().positive(),
    byWeekday: z.array(weekdaySchema).optional(),
    until: isoDateSchema.optional(),
    count: z.number().int().positive().optional(),
    exceptions: z.array(isoDateSchema),
  })
  .refine((r) => !(r.until !== undefined && r.count !== undefined), 'use until or count, not both')
export type RecurrenceRule = z.infer<typeof recurrenceRuleSchema>

// ---- Calendar (6.1) ------------------------------------------------------------------------------

export const blockKindSchema = z.enum(['lecture', 'study', 'training', 'project', 'game', 'appointment', 'other'])
export const blockStatusSchema = z.enum(['planned', 'done', 'auto-done', 'partly', 'skipped', 'missed', 'cancelled'])
export type BlockStatus = z.infer<typeof blockStatusSchema>

export const blockSchema = z.object({
  ...baseShape,
  type: z.literal('block'),
  title: z.string().min(1),
  start: isoDateTimeSchema,
  end: isoDateTimeSchema,
  goal: z.string().optional(),
  kind: blockKindSchema,
  linked: z.object({ kind: z.enum(['pdf', 'project', 'game']), ref: z.string() }).optional(),
  location: z.string().optional(),
  outdoor: z.boolean(),
  source: z.enum(['manual', 'cis', 'sogo', 'plan']),
  status: blockStatusSchema,
  recurrence: recurrenceRuleSchema.optional(),
  seriesId: z.string().optional(),
  /** Task groups the user is away from during this block (FR-ORA-21), e.g. ['Home'] for a trip. */
  awayFrom: z.array(z.string().min(1)).optional(),
  /** A vacation or all-day entry: start is 00:00 of the first day, end 00:00 of the day after the last (Vienna). Never in the timed grid. */
  allDay: z.boolean().optional(),
  /** true: shown, but does not block planning. Absent or false: blocks planning. */
  free: z.boolean().optional(),
  /** The recurring task this block was scheduled from by drag and drop (FR-ORA-19). */
  taskId: ulidSchema.optional(),
})
export type Block = z.infer<typeof blockSchema>

export const milestoneSchema = z.object({
  ...baseShape,
  type: z.literal('milestone'),
  title: z.string().min(1),
  date: isoDateSchema,
  goal: z.string().optional(),
})
export type Milestone = z.infer<typeof milestoneSchema>

export const goalSchema = z.object({
  ...baseShape,
  type: z.literal('goal'),
  title: z.string().min(1),
  colour: colourSchema,
  goalType: z.enum(['study', 'athletic', 'learning', 'project', 'personal']),
  startDate: isoDateSchema,
  targetDate: isoDateSchema.optional(),
  targetValue: z.object({ kind: z.string(), value: z.union([z.number(), z.string()]) }).optional(),
})
export type Goal = z.infer<typeof goalSchema>

export const recurringTaskSchema = z.object({
  ...baseShape,
  type: z.literal('recurring-task'),
  title: z.string().min(1),
  interval: z.object({ unit: z.enum(['hours', 'days', 'weeks']), n: z.number().int().positive() }),
  lastReset: isoDateTimeSchema,
  /** How long doing it takes; used when dragging the task into the calendar (FR-ORA-19). */
  durationMin: z.number().int().positive().max(24 * 60).optional(),
  /** Group / context, e.g. 'Home' (FR-ORA-20). Frozen while away from it (FR-ORA-21). */
  group: z.string().min(1).optional(),
})
export type RecurringTask = z.infer<typeof recurringTaskSchema>

/** If endTime <= startTime the window wraps past midnight (e.g. sleep 23:00-07:00). */
export const constraintSchema = z.object({
  ...baseShape,
  type: z.literal('constraint'),
  label: z.string().min(1),
  weekdays: z.array(weekdaySchema).min(1),
  startTime: timeOfDaySchema,
  endTime: timeOfDaySchema,
  kind: z.enum(['sleep', 'meal', 'commute', 'work', 'other']),
})
export type Constraint = z.infer<typeof constraintSchema>

// ---- Alessandro: private personal data ------------------------------------------------------------

export const thoughtDaySchema = z.object({
  ...baseShape,
  type: z.literal('thought'),
  date: isoDateSchema,
  thoughts: z.array(z.string()).max(3),
})
export type ThoughtDay = z.infer<typeof thoughtDaySchema>

export const reviewSchema = z.object({
  ...baseShape,
  type: z.literal('review'),
  kind: z.enum(['daily', 'weekly', 'catchup']),
  rangeStart: isoDateSchema,
  rangeEnd: isoDateSchema,
  private: z.literal(true),
})
export type Review = z.infer<typeof reviewSchema>

/** `target` is a block id or the literal 'schedule' (FR-ORA-11). */
export const feedbackSchema = z.object({
  ...baseShape,
  type: z.literal('feedback'),
  target: z.union([z.literal('schedule'), ulidSchema]),
  text: z.string().min(1),
  private: z.literal(true),
})
export type Feedback = z.infer<typeof feedbackSchema>

// ---- Carmine: manually logged workouts (FR-CAR-04..08; private health data) -------------------------

/** One lifting set. `weightKg` 0 = bodyweight; `rpe` = rate of perceived exertion 1-10. */
export const liftSetSchema = z.object({
  exercise: z.string().min(1),
  reps: z.number().int().positive(),
  weightKg: z.number().min(0),
  rpe: z.number().min(1).max(10).optional(),
  warmup: z.boolean().optional(),
})
export type LiftSet = z.infer<typeof liftSetSchema>

/** One running split (e.g. per km or per interval). */
export const runSplitSchema = z.object({
  distanceKm: z.number().positive(),
  durationSec: z.number().positive(),
  avgHeartRate: z.number().int().positive().optional(),
  kind: z.enum(['warmup', 'work', 'recovery', 'cooldown', 'steady']).optional(),
})
export type RunSplit = z.infer<typeof runSplitSchema>

export const workoutSchema = z.object({
  ...baseShape,
  type: z.literal('workout'),
  sport: z.enum(['lifting', 'running', 'other']),
  title: z.string().min(1),
  start: isoDateTimeSchema,
  durationMin: z.number().positive().optional(),
  /** Calendar block this workout fulfils (evidence, FR-TIT-09 / FR-CAR-03). */
  blockId: ulidSchema.optional(),
  goal: z.string().optional(),
  sets: z.array(liftSetSchema),
  splits: z.array(runSplitSchema),
  private: z.literal(true),
})
export type Workout = z.infer<typeof workoutSchema>

// ---- Emilio: mail summaries (FR-EMI-03..11; private; never full mail bodies, FR-EMI-10) --------------

export const mailItemSchema = z.object({
  account: z.enum(['gmail', 'sogo']),
  messageId: z.string().min(1),
  from: z.string(),
  subject: z.string(),
  date: isoDateTimeSchema,
  summary: z.string(),
  importance: z.enum(['important', 'normal', 'low']),
  why: z.string().optional(),
  /** User correction of the classification (FR-EMI-05). */
  corrected: z.enum(['important', 'normal', 'low']).optional(),
  kind: z.enum(['plain', 'reservation', 'timetable-change', 'deadline', 'command']).optional(),
})
export type MailItem = z.infer<typeof mailItemSchema>

/** One file per Vienna day with the summaries of that day's mail. */
export const mailDaySchema = z.object({
  ...baseShape,
  type: z.literal('mail-day'),
  date: isoDateSchema,
  items: z.array(mailItemSchema),
  private: z.literal(true),
})
export type MailDay = z.infer<typeof mailDaySchema>

export const commandSchema = z.object({
  ...baseShape,
  type: z.literal('command'),
  raw: z.string().min(1),
  interpreted: z.record(z.string(), z.unknown()).optional(),
  result: z.string().optional(),
})
export type Command = z.infer<typeof commandSchema>

/** BR-01 / BR-09: AI never changes the calendar directly; every suggestion carries a one-line reason. */
export const suggestionSchema = z.object({
  ...baseShape,
  type: z.literal('suggestion'),
  kind: z.enum(['calendar-change', 'new-block', 'todo', 'recurring-reset']),
  reason: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  state: z.enum(['pending', 'accepted', 'dismissed']),
})
export type Suggestion = z.infer<typeof suggestionSchema>

/** Body parts on the watch's gym screen, in display order; unknown exercises go under `Other` (P9). */
export const WATCH_BODY_PARTS = ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core', 'Other'] as const
export type WatchBodyPart = (typeof WATCH_BODY_PARTS)[number]

export const settingsSchema = z.object({
  ...baseShape,
  type: z.literal('settings'),
  autostart: z.boolean(),
  escapeHotkey: z.string().min(1),
  /** Command bar hotkey (FR-AL-40); default Control+Alt+Space. */
  commandHotkey: z.string().min(1).optional(),
  timeZone: z.string().min(1),
  localModel: z.string().min(1),
  titoExclude: z.array(z.string()),
  /** OpenCode models tried in order when Claude credits run out (Umberto); default in code (DEFAULT_FALLBACK_MODELS). */
  umbertoFallbackModels: z.array(z.string().min(1)).optional(),
  /** Backup destinations (FR-SYN-10); empty = default next to the data folder. */
  backupTargets: z.array(z.string()).optional(),
  /** Accounts: user names only; passwords/tokens live in the encrypted secret store (BR-05). */
  moodle: z.object({ baseUrl: z.string().url(), user: z.string().optional() }).optional(),
  sogo: z.object({ user: z.string().min(1) }).optional(),
  mail: z
    .object({
      gmail: z.object({ user: z.string().min(1), address: z.string().optional() }).optional(),
      sogo: z.object({ user: z.string().min(1), address: z.string().optional(), host: z.string().optional() }).optional(),
      alwaysImportant: z.array(z.string()),
      neverImportant: z.array(z.string()),
    })
    .optional(),
  /** Vienna by default (Matteo, FR-MAT-01). */
  weather: z.object({ lat: z.number(), lon: z.number(), place: z.string() }).optional(),
  /** Orazio view options (spec change 2026-11): defaults in code (resolvePrefs), so old files stay valid. */
  calendar: z
    .object({
      startHour: z.number().int().min(0).max(12),
      endHour: z.number().int().min(14).max(24),
      showWeekends: z.boolean(),
      hourHeight: z.enum(['compact', 'normal', 'roomy']),
    })
    .optional(),
  /** Tito nudges (FR-TIT-06..08); defaults in code (resolveNudges). */
  nudges: z
    .object({
      enabled: z.boolean(),
      notifyAfterMin: z.number().min(1).max(240),
      fullscreenAfterMin: z.number().min(1).max(240),
      allowed: z.record(z.string(), z.array(z.string())),
    })
    .optional(),
  /** Garmin watch (P9): ntfy focus pushes (empty URL = off) and the user's exercise -> body-part list. The access key lives in the secret store. */
  watch: z
    .object({
      ntfyUrl: z.string().max(300),
      ntfyTopic: z.string().max(100),
      bodyParts: z.record(z.string().trim().min(1).max(80), z.enum(WATCH_BODY_PARTS)),
    })
    .optional(),
})
export type Settings = z.infer<typeof settingsSchema>

// ---- Plans, quiz, videos (P7) ----------------------------------------------------------------------

/**
 * A generated study or training plan (FR-ORA-31..34). While `preview` the proposed blocks live in the Markdown body
 * (JSON); `applied` lists the real blocks that were written (BR-01: only on the user's accept).
 */
export const planSchema = z.object({
  ...baseShape,
  type: z.literal('plan'),
  kind: z.enum(['study', 'training']),
  goalId: z.string().min(1),
  milestoneId: z.string().optional(),
  createdBlocks: z.array(z.string()),
  status: z.enum(['preview', 'applied', 'archived']),
})
export type Plan = z.infer<typeof planSchema>

/** One question of the revision quiz (FR-UMB-10/11); private because it is built from the user's own notes. */
export const quizCardSchema = z.object({
  ...baseShape,
  type: z.literal('quiz-card'),
  /** Path relative to `uni/`. */
  pdfPath: z.string().min(1),
  page: z.number().int().min(1),
  question: z.string().min(1),
  answer: z.string().min(1),
  choices: z.array(z.string().min(1)).min(2).max(6).optional(),
  ease: z.number().min(1.3),
  intervalDays: z.number().int().min(0),
  due: isoDateSchema,
  history: z.array(z.object({ date: isoDateSchema, grade: z.number().int().min(0).max(5) })),
  /** Umberto step 3: brief topic ids; cards made before that carry none until the brief tags them. */
  topics: z.array(z.string().min(1)).optional(),
  source: z.enum(['starter', 'chat', 'own', 'legacy']).optional(),
  /** Course id (`WS2026/algorithms`); absent on old cards (then derived from `pdfPath`). */
  course: z.string().min(1).optional(),
})
export type QuizCard = z.infer<typeof quizCardSchema>

/** A recommended video of a learning goal's week (FR-ORA-41..43); the URL is https only. */
export const videoPickSchema = z.object({
  ...baseShape,
  type: z.literal('video-pick'),
  goalId: z.string().min(1),
  /** Monday of the week it was picked for. */
  week: isoDateSchema,
  title: z.string().min(1),
  channel: z.string().min(1),
  url: z.url().refine((u) => u.startsWith('https://'), 'https only'),
  lengthMin: z.number().positive().optional(),
  why: z.string().min(1),
  feedback: z.enum(['watched', 'too-easy', 'too-hard', 'not-useful']).optional(),
})
export type VideoPick = z.infer<typeof videoPickSchema>

// ---- Registry ------------------------------------------------------------------------------------

export const ENTITY_SCHEMAS = {
  block: blockSchema,
  milestone: milestoneSchema,
  goal: goalSchema,
  'recurring-task': recurringTaskSchema,
  constraint: constraintSchema,
  thought: thoughtDaySchema,
  review: reviewSchema,
  feedback: feedbackSchema,
  command: commandSchema,
  workout: workoutSchema,
  'mail-day': mailDaySchema,
  suggestion: suggestionSchema,
  settings: settingsSchema,
  plan: planSchema,
  'quiz-card': quizCardSchema,
  'video-pick': videoPickSchema,
} as const

export interface EntityByType {
  block: Block
  milestone: Milestone
  goal: Goal
  'recurring-task': RecurringTask
  constraint: Constraint
  thought: ThoughtDay
  review: Review
  feedback: Feedback
  command: Command
  workout: Workout
  'mail-day': MailDay
  suggestion: Suggestion
  settings: Settings
  plan: Plan
  'quiz-card': QuizCard
  'video-pick': VideoPick
}
export type EntityType = keyof EntityByType
export type AnyEntity = EntityByType[EntityType]

/** A parsed entity file: YAML frontmatter, Markdown body, path relative to the data folder. */
export interface EntityFile<T extends BaseEntity = AnyEntity> {
  frontmatter: T
  body: string
  path: string
}

/**
 * Types whose content is private (BR-02). `tito` and `mail-summary` are not Markdown entities
 * (daily JSONL / mail module output) but are private data classes the privacy gate must know.
 */
/** `command` holds raw typed text (may contain thoughts); `suggestion` reasons may quote thoughts (BR-09). */
export const PRIVATE_ENTITY_TYPES = ['thought', 'review', 'feedback', 'workout', 'command', 'suggestion', 'mail-day', 'quiz-card', 'tito', 'mail-summary'] as const
export type PrivateEntityType = (typeof PRIVATE_ENTITY_TYPES)[number]
