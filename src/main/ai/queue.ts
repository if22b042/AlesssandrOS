/**
 * Per-provider task queue (FR-AI-06, FR-AI-08): one job at a time, unavailable provider -> retry with backoff
 * while the app runs, and `notBefore` for scheduled background batches.
 */

export type JobOutcome<R> = { kind: 'done'; value: R } | { kind: 'retry'; reason: string }

/** What the caller of `enqueue` learns first: the result, or that the job was queued for a retry. */
export type Settled<R> = { kind: 'done'; value: R } | { kind: 'queued'; reason: string }

/** Retry delays in minutes: 1, 5, 15, then 60 for every further attempt (FR-AI-08). */
export const DEFAULT_BACKOFF_MS = [1, 5, 15, 60].map((m) => m * 60_000)

export interface QueueOptions<R> {
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  backoffMs?: number[]
  /** A job that was reported as queued has now finished. */
  onLateResult?: (value: R) => void
}

interface Item<R> {
  job: () => Promise<JobOutcome<R>>
  notBefore: number
  attempts: number
  settled: boolean
  settle: (s: Settled<R>) => void
}

export class ProviderQueue<R> {
  private items: Item<R>[] = []
  private current: Item<R> | undefined
  private timer: unknown
  private readonly backoff: number[]

  constructor(private readonly opts: QueueOptions<R>) {
    this.backoff = opts.backoffMs && opts.backoffMs.length > 0 ? opts.backoffMs : DEFAULT_BACKOFF_MS
  }

  /** Jobs waiting (scheduled for later or waiting for a retry); the one running right now is not counted. */
  get queued(): number {
    return this.items.filter((i) => i !== this.current).length
  }

  /** `job` must not throw; it reports 'retry' for an unavailable provider. */
  enqueue(job: () => Promise<JobOutcome<R>>, notBefore = 0): Promise<Settled<R>> {
    return new Promise((resolve) => {
      this.items.push({ job, notBefore, attempts: 0, settled: false, settle: resolve })
      void this.pump()
    })
  }

  private async pump(): Promise<void> {
    if (this.current) return
    for (;;) {
      this.clear()
      const t = this.opts.now()
      const item = this.items.find((i) => i.notBefore <= t)
      if (!item) {
        this.arm()
        return
      }
      this.current = item
      let outcome: JobOutcome<R>
      try {
        outcome = await item.job()
      } catch {
        outcome = { kind: 'retry', reason: 'Unexpected error, will retry later' }
      }
      this.current = undefined
      if (outcome.kind === 'done') {
        this.items = this.items.filter((i) => i !== item)
        if (item.settled) this.opts.onLateResult?.(outcome.value)
        else item.settle(outcome)
        item.settled = true
      } else {
        item.attempts += 1
        item.notBefore = this.opts.now() + (this.backoff[Math.min(item.attempts, this.backoff.length) - 1] ?? 60 * 60_000)
        if (!item.settled) {
          item.settled = true
          item.settle({ kind: 'queued', reason: outcome.reason })
        }
      }
    }
  }

  private clear(): void {
    if (this.timer !== undefined) this.opts.clearTimer(this.timer)
    this.timer = undefined
  }

  private arm(): void {
    if (this.items.length === 0) return
    const next = Math.min(...this.items.map((i) => i.notBefore))
    this.timer = this.opts.setTimer(() => {
      this.timer = undefined
      void this.pump()
    }, Math.max(0, next - this.opts.now()))
  }
}
