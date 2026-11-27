import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { normaliseProcess } from '../../shared/rituals'
import { resolveNudges, TITO_CATEGORIES, type CategoriesResponse, type NudgeView, type TitoCurrent, type TitoSummary } from '../../shared/tito'
import { isoDateSchema } from '../../shared/types'
import type { TitoSample } from '../../tito/TitoRecorder'
import type { DataStore } from '../data/DataStore'
import { loadSettings } from '../shell/settings'
import { createJob, type Job } from '../wiring/scheduler'
import { titoSegments } from '../wiring/tito'
import { parsePayload, readFileOrNull, viennaDay, type Handle } from '../wiring/util'
import { summarize } from './aggregate'
import { activeBlock } from './blocks'
import { classify, type CategoryContext, type ProjectRef } from './categories'
import { categoryNameSchema, loadMappings, setMapping } from './mappings'
import { activityLabel, dismissNudge, initialNudgeState, nudgeMessage, snoozeBlock, stepNudge, type NudgeInput, type NudgeState } from './nudge'
import { runRetention, type RetentionResult } from './retention'
import { newestSample } from './samples'
import { fullscreenAppInFront, runningProcesses } from './system'

const MAX_RANGE_DAYS = 31
const DAY_MS = 86_400_000

const summarySchema = z.strictObject({ from: isoDateSchema, to: isoDateSchema })
const recategoriseSchema = z.strictObject({
  kind: z.enum(['process', 'site']),
  name: z.string().trim().min(1).max(120),
  category: categoryNameSchema.nullable(),
})
const nudgeActionSchema = z.strictObject({ action: z.enum(['back', 'snooze']) })

export interface TitoInsightsDeps {
  handle: Handle
  store: DataStore
  dataRoot: string
  device: string
  /** Native notification (Electron `Notification`). */
  notify: (title: string, body: string) => void
  /** Brings the main window to the front on `#nudge`. */
  showNudge: () => void
  hideWindow: () => void
  now?: () => Date
  /** Overrides for tests and non-Windows. */
  processes?: () => Promise<Set<string>>
  fullscreen?: () => Promise<boolean>
  read?: (path: string) => Promise<string | null>
  listProjects?: () => Promise<ProjectRef[]>
  tickMs?: number
  /** Tests pass false and call tick()/retention() themselves. */
  autoStart?: boolean
}

export interface TitoInsightsHandle {
  /** One on-plan check (also what the minute timer runs). */
  tick(): Promise<void>
  retention(): Promise<RetentionResult>
  stop(): void
}

/** Date strings from `from` to `to` inclusive (at most 31). */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`) && out.length < MAX_RANGE_DAYS; t += DAY_MS) out.push(viennaDay(new Date(t)))
  return out
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? ''
}

async function registeredProjects(dataRoot: string, read: (p: string) => Promise<string | null>): Promise<ProjectRef[]> {
  const text = await read(join(dataRoot, 'projects', 'registry.json'))
  if (!text) return []
  try {
    const data: unknown = JSON.parse(text)
    return Array.isArray(data)
      ? data
          .filter((p): p is ProjectRef => !!p && typeof p.name === 'string' && typeof p.folder === 'string')
          .map((p) => ({ name: p.name, folder: p.folder, ...(typeof p.url === 'string' ? { url: p.url } : {}) }))
      : []
  } catch {
    return []
  }
}

/** Normalised exe names of the manual games in Giacomo (BR-08). */
async function manualGameProcesses(dataRoot: string, read: (p: string) => Promise<string | null>): Promise<Set<string>> {
  const text = await read(join(dataRoot, 'games', 'registry.json'))
  const out = new Set<string>()
  if (!text) return out
  try {
    const data: unknown = JSON.parse(text)
    if (Array.isArray(data)) for (const g of data) if (g && typeof g.exePath === 'string') out.add(normaliseProcess(baseName(g.exePath)))
  } catch {
    // an unreadable registry means no known game exes
  }
  return out
}

/** Registers the tito insight channels and starts the minute check and the daily retention job. */
export function registerTitoInsights(deps: TitoInsightsDeps): TitoInsightsHandle {
  const { handle, store, dataRoot, device } = deps
  const now = deps.now ?? ((): Date => new Date())
  const read = deps.read ?? readFileOrNull
  const processes = deps.processes ?? runningProcesses
  const fullscreen = deps.fullscreen ?? fullscreenAppInFront
  const projects = deps.listProjects ?? ((): Promise<ProjectRef[]> => registeredProjects(dataRoot, read))
  const C = CHANNELS.tito

  const context = async (): Promise<CategoryContext> => ({ mappings: await loadMappings(dataRoot), gameProcesses: await manualGameProcesses(dataRoot, read) })

  async function newest(): Promise<TitoSample | null> {
    const text = await read(join(dataRoot, 'tito', device, `${viennaDay(now())}.jsonl`))
    return text ? newestSample(text) : null
  }

  handle(C.summary, async (payload): Promise<TitoSummary> => {
    const { from, to } = parsePayload(C.summary, summarySchema, payload)
    if (from > to) throw new Error('tito:summary: from is after to')
    const samples: TitoSample[] = []
    for (const date of datesBetween(from, to)) samples.push(...(await titoSegments(dataRoot, date)))
    return summarize(samples, await context(), await projects(), { from, to })
  })

  handle(C.current, async (): Promise<TitoCurrent | null> => {
    const s = await newest()
    if (!s) return null
    const c = classify(s.process, s.title, await context())
    return { device: s.device, app: c.app, ...(c.site ? { site: c.site } : {}), category: c.category, idle: s.idle, start: s.start, end: s.end }
  })

  handle(C.categories, async (): Promise<CategoriesResponse> => ({ categories: TITO_CATEGORIES, mappings: await loadMappings(dataRoot) }))
  handle(C.recategorise, async (payload): Promise<CategoriesResponse> => {
    const req = parsePayload(C.recategorise, recategoriseSchema, payload)
    return { categories: TITO_CATEGORIES, mappings: await setMapping(dataRoot, req.kind, req.name, req.category) }
  })

  // ---- on-plan check and nudges (FR-TIT-06..08) -------------------------------------------------------
  let state: NudgeState = initialNudgeState()
  let pending: NudgeView | null = null

  handle(C.nudgeState, () => pending)
  handle(C.nudgeAction, (payload) => {
    const { action } = parsePayload(C.nudgeAction, nudgeActionSchema, payload)
    state = action === 'snooze' && pending ? snoozeBlock(state, pending.blockId) : dismissNudge(state)
    pending = null
    deps.hideWindow()
  })

  async function tick(): Promise<void> {
    const at = now()
    const nowMs = at.getTime()
    const settings = resolveNudges((await loadSettings(store)).nudges)
    const blocks = (await store.list('block')).map((f) => f.frontmatter)
    const block = activeBlock(blocks, nowMs, viennaDay(at))
    const current = await newest()
    if (!block) pending = null
    const gameNames = await manualGameProcesses(dataRoot, read)
    const input: NudgeInput = {
      now: nowMs,
      block: block ? { id: block.id, title: block.title, kind: block.kind } : null,
      current,
      gameRunning: current ? gameNames.has(normaliseProcess(current.process)) : false,
      otherFullscreen: false,
      settings,
    }
    let result = stepNudge(state, input)
    if (result.step.action !== 'none') {
      // BR-08: ask the system only when a nudge is about to fire.
      const running = input.gameRunning || [...(await processes())].some((p) => gameNames.has(p))
      const full = running ? false : await fullscreen()
      if (running || full) result = stepNudge(state, { ...input, gameRunning: running, otherFullscreen: full })
    }
    state = result.state
    const step = result.step
    if (!block || !current || step.action === 'none') return
    if (step.action === 'notify') {
      const { title, body } = nudgeMessage(block, current, step.offPlanMinutes)
      deps.notify(title, body)
    } else {
      pending = { blockId: block.id, blockTitle: block.title, blockKind: block.kind, activity: activityLabel(current), offPlanMinutes: step.offPlanMinutes }
      deps.showNudge()
    }
  }

  async function retention(): Promise<RetentionResult> {
    return runRetention({ dataRoot, today: viennaDay(now()), ctx: await context(), projects: await projects() })
  }

  const tickJob: Job<null> = createJob({
    intervalMs: deps.tickMs ?? 60_000,
    task: async () => {
      await tick()
      return { result: null }
    },
  })
  const retentionJob: Job<RetentionResult> = createJob({
    intervalMs: DAY_MS,
    task: async () => ({ result: await retention() }),
  })
  if (deps.autoStart !== false) {
    tickJob.start()
    retentionJob.start()
  }
  return {
    tick,
    retention,
    stop: () => {
      tickJob.stop()
      retentionJob.stop()
    },
  }
}
