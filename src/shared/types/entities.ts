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
})
export type Settings = z.infer<typeof settingsSchema>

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
export const PRIVATE_ENTITY_TYPES = ['thought', 'review', 'feedback', 'workout', 'command', 'suggestion', 'mail-day', 'tito', 'mail-summary'] as const
export type PrivateEntityType = (typeof PRIVATE_ENTITY_TYPES)[number]
