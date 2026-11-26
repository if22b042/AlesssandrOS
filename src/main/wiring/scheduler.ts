import type { SyncStatus } from './types'
import { calmMessage } from './util'

export type Outcome<R> = { skipped: true } | { skipped?: false; result: R; error?: string }

export interface JobState<R> {
  syncing: boolean
  lastRun: string | null
  lastError: string | null
  last: R | null
}

export interface Job<R> {
  /** Runs the task; if one is already running, joins it (never two at once). Never rejects. */
  runNow(): Promise<void>
  /** Runs once immediately, then every `intervalMs`. */
  start(): void
  stop(): void
  state(): JobState<R>
}

export interface JobOptions<R> {
  intervalMs: number
  task: () => Promise<Outcome<R>>
  now?: () => Date
}

export function createJob<R>({ intervalMs, task, now = () => new Date() }: JobOptions<R>): Job<R> {
  const state: JobState<R> = { syncing: false, lastRun: null, lastError: null, last: null }
  let inflight: Promise<void> | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  const runNow = (): Promise<void> => {
    if (inflight) return inflight
    state.syncing = true
    inflight = (async () => {
      try {
        const outcome = await task()
        if (outcome.skipped) return
        state.last = outcome.result
        state.lastError = outcome.error ?? null
        state.lastRun = now().toISOString()
      } catch (e) {
        state.lastError = calmMessage(e)
        state.lastRun = now().toISOString()
      } finally {
        state.syncing = false
        inflight = undefined
      }
    })()
    return inflight
  }

  return {
    runNow,
    start() {
      if (timer) return
      void runNow()
      timer = setInterval(() => void runNow(), intervalMs)
      timer.unref()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = undefined
    },
    state: () => ({ ...state }),
  }
}

export function statusOf<R>(job: Job<R>, configured: boolean): SyncStatus<R> {
  return { configured, ...job.state() }
}
