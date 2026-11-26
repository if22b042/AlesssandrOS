/** Owner: B8b. Command bar action schema (FR-AL-41/42): what a typed line is interpreted into. */
import { z } from 'zod'
import { blockKindSchema, isoDateSchema, isoDateTimeSchema, liftSetSchema, runSplitSchema, timeOfDaySchema } from '../types'

const text = z.string().trim().min(1)

const createBlock = z.object({
  action: z.literal('create-block'),
  title: text,
  start: isoDateTimeSchema,
  end: isoDateTimeSchema.optional(),
  durationMin: z.number().positive().optional(),
  kind: blockKindSchema.optional(),
  goal: z.string().optional(),
})
const createMilestone = z.object({
  action: z.literal('create-milestone'),
  title: text,
  date: isoDateSchema,
  time: timeOfDaySchema.optional(),
})
const createRecurring = z.object({
  action: z.literal('create-recurring'),
  title: text,
  every: z.object({ n: z.number().int().positive(), unit: z.enum(['hours', 'days', 'weeks']) }),
})
const addThought = z.object({ action: z.literal('add-thought'), text })
const addTodo = z.object({ action: z.literal('add-todo'), project: text, text })
const open = z.object({ action: z.literal('open'), target: text })
const addToUmberto = z.object({ action: z.literal('add-to-umberto'), text })
const logWorkout = z.object({
  action: z.literal('log-workout'),
  sport: z.enum(['lifting', 'running']),
  title: z.string().optional(),
  sets: z.array(liftSetSchema).optional(),
  splits: z.array(runSplitSchema).optional(),
})
const search = z.object({ action: z.literal('search'), query: text })
const unknown = z.object({ action: z.literal('unknown') })

const confidence = z.number().min(0).max(1)

/** The interpreted action without the confidence fields (what the model proposes). */
export const commandBodySchema = z.discriminatedUnion('action', [
  createBlock,
  createMilestone,
  createRecurring,
  addThought,
  addTodo,
  open,
  addToUmberto,
  logWorkout,
  search,
  unknown,
])

export const commandActionSchema = z.discriminatedUnion('action', [
  createBlock.extend({ confidence, needsConfirmation: z.boolean() }),
  createMilestone.extend({ confidence, needsConfirmation: z.boolean() }),
  createRecurring.extend({ confidence, needsConfirmation: z.boolean() }),
  addThought.extend({ confidence, needsConfirmation: z.boolean() }),
  addTodo.extend({ confidence, needsConfirmation: z.boolean() }),
  open.extend({ confidence, needsConfirmation: z.boolean() }),
  addToUmberto.extend({ confidence, needsConfirmation: z.boolean() }),
  logWorkout.extend({ confidence, needsConfirmation: z.boolean() }),
  search.extend({ confidence, needsConfirmation: z.boolean() }),
  unknown.extend({ confidence, needsConfirmation: z.boolean() }),
])

export type CommandBody = z.infer<typeof commandBodySchema>
export type CommandAction = z.infer<typeof commandActionSchema>
export type CommandActionType = CommandAction['action']

export const COMMAND_ACTION_TYPES: readonly CommandActionType[] = [
  'create-block',
  'create-milestone',
  'create-recurring',
  'add-thought',
  'add-todo',
  'open',
  'add-to-umberto',
  'log-workout',
  'search',
  'unknown',
]

export const CONFIDENCE_THRESHOLD = 0.8

/** Where an interpretation came from: the deterministic fast parser (explicit syntax) or the local model. */
export type CommandSource = 'fast' | 'model'

/**
 * FR-AL-42 / BR-01. Explicit syntax the fast parser recognised is the user's own direct instruction and runs
 * immediately (with undo). A model interpretation runs directly only for `open` and `search`; anything else, or
 * any low-confidence result, is shown for confirmation first.
 */
export function needsConfirmation(action: CommandActionType, confidenceValue: number, source: CommandSource = 'model'): boolean {
  if (confidenceValue < CONFIDENCE_THRESHOLD) return true
  if (source === 'fast') return action === 'unknown'
  return action !== 'open' && action !== 'search'
}

/** Attach confidence and the confirmation rule to a body. */
export function withConfidence(body: CommandBody, confidenceValue: number, source: CommandSource = 'model'): CommandAction {
  return { ...body, confidence: confidenceValue, needsConfirmation: needsConfirmation(body.action, confidenceValue, source) }
}
