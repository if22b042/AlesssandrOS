import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { isoDateSchema } from '../../shared/types'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import { appendTodo } from '../projects/status'
import { titoSegments } from '../wiring/tito'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../wiring/util'
import { patchBlock } from './blocks'
import { applySuggestion, dismissSuggestion } from './apply'
import { catchUp } from './catchup'
import type { ProjectRef, RitualsEnv } from './env'
import { markRitual, ritualModeFor } from './mode'
import { dayReview } from './review'
import { suggest } from './suggest'
import { weeklyData } from './weekly'

export type { RitualsEnv } from './env'
export * from './types'

const dateSchema = z.strictObject({ date: isoDateSchema, refresh: z.boolean().optional() })
const suggestSchema = z.strictObject({ date: isoDateSchema })
const idSchema = z.strictObject({ id: z.string().min(1).max(64) })
const catchUpSchema = z.strictObject({ choice: z.enum(['lighter', 'fresh']), answer: z.string().max(500).optional() })
const weeklySchema = z.strictObject({ weekStart: isoDateSchema })
const markSchema = z.strictObject({ event: z.enum(['shown', 'ritual', 'celebrated']) })
const statusSchema = z.strictObject({ blockId: z.string().min(1).max(80), status: z.enum(['done', 'partly', 'skipped']) })

export interface RitualsDeps {
  handle: Handle
  store: DataStore
  dataRoot: string
  device: string
  ai: Pick<AiLayer, 'run'>
  now?: () => Date
  /** Overrides for tests. */
  readTito?: RitualsEnv['readTito']
  listProjects?: RitualsEnv['listProjects']
  addTodo?: RitualsEnv['addTodo']
}

/** Reads Fabio's registry file without validating folders; unknown shapes give an empty list. */
async function registeredProjects(dataRoot: string): Promise<ProjectRef[]> {
  const text = await readFileOrNull(join(dataRoot, 'projects', 'registry.json'))
  if (!text) return []
  try {
    const data: unknown = JSON.parse(text)
    return Array.isArray(data)
      ? data.filter((p): p is ProjectRef => !!p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.folder === 'string')
      : []
  } catch {
    return []
  }
}

export function createRitualsEnv(deps: Omit<RitualsDeps, 'handle'>): RitualsEnv {
  return {
    store: deps.store,
    ai: deps.ai,
    device: deps.device,
    now: deps.now ?? (() => new Date()),
    readTito: deps.readTito ?? ((date) => titoSegments(deps.dataRoot, date)),
    listProjects: deps.listProjects ?? (() => registeredProjects(deps.dataRoot)),
    addTodo: deps.addTodo ?? ((project, text) => appendTodo(join(project.folder, 'STATUS.md'), text, { read: readFileOrNull, writeAtomic: writeFileAtomic })),
    stateFile: join(deps.dataRoot, 'alessandro', 'ritual-state.json'),
  }
}

/** Registers `rituals:*` (FR-AL-01..34). Every model call is a local task with private-tagged input (BR-02). */
export function registerRituals(deps: RitualsDeps): RitualsEnv {
  const { handle } = deps
  const env = createRitualsEnv(deps)
  const C = CHANNELS.rituals

  handle(C.dayReview, (p) => {
    const { date, refresh } = parsePayload(C.dayReview, dateSchema, p)
    return dayReview(env, date, refresh === true)
  })
  handle(C.suggest, (p) => suggest(env, parsePayload(C.suggest, suggestSchema, p).date))
  handle(C.applySuggestion, (p) => applySuggestion(env, parsePayload(C.applySuggestion, idSchema, p).id))
  handle(C.dismissSuggestion, (p) => dismissSuggestion(env, parsePayload(C.dismissSuggestion, idSchema, p).id))
  handle(C.mode, () => ritualModeFor(env))
  handle(C.catchUp, (p) => {
    const { choice, answer } = parsePayload(C.catchUp, catchUpSchema, p)
    return catchUp(env, choice, answer)
  })
  handle(C.weekly, (p) => weeklyData(env, parsePayload(C.weekly, weeklySchema, p).weekStart))
  handle(C.mark, (p) => markRitual(env, parsePayload(C.mark, markSchema, p).event))
  handle(C.setStatus, async (p) => {
    const { blockId, status } = parsePayload(C.setStatus, statusSchema, p)
    if (!(await patchBlock(env, blockId, { status }))) throw new Error('rituals:set-status: unknown block')
  })
  return env
}
