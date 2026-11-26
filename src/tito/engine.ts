import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { TitoSample, TitoState } from './TitoRecorder'

export interface ProbeResult {
  process: string
  title: string
  idleMs: number
}

export interface TitoEngineOptions {
  dataRoot: string
  device: string
  exclude?: string[]
  probeIntervalMs?: number
  flushIntervalMs?: number
  idleThresholdMs?: number
  probe?: () => ProbeResult | null | Promise<ProbeResult | null>
  now?: () => number
  onState?: (state: TitoState) => void
  writeSample?: (sample: TitoSample) => Promise<void>
}

export interface ChildLike {
  postMessage(message: unknown): void
  on(event: string, listener: (...args: unknown[]) => void): void
  off?(event: string, listener: (...args: unknown[]) => void): void
  kill?(): void | boolean
}

interface OpenSegment {
  process: string
  title: string
  idle: boolean
  key: string
  startMs: number
}

interface ViennaParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  offsetMinutes: number
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  const value = parts.find((p) => p.type === type)?.value
  if (value === undefined) throw new Error(`missing date part: ${type}`)
  return Number(value)
}

function viennaParts(input: number): ViennaParts {
  const ms = Math.floor(input / 1000) * 1000
  const parts = clock.formatToParts(new Date(ms))
  const year = part(parts, 'year')
  const month = part(parts, 'month')
  const day = part(parts, 'day')
  const hour = part(parts, 'hour') % 24
  const minute = part(parts, 'minute')
  const second = part(parts, 'second')
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  return { year, month, day, hour, minute, second, offsetMinutes: (asUtc - ms) / 60_000 }
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

export function formatVienna(ms: number): string {
  // Floor to the second so the offset is a whole number of minutes.
  const p = viennaParts(Math.floor(ms / 1000) * 1000)
  const offset = Math.abs(p.offsetMinutes)
  const sign = p.offsetMinutes < 0 ? '-' : '+'
  return (
    `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}` +
    `T${pad(p.hour, 2)}:${pad(p.minute, 2)}:${pad(p.second, 2)}` +
    `${sign}${pad(Math.floor(offset / 60), 2)}:${pad(offset % 60, 2)}`
  )
}

export function viennaDate(ms: number): string {
  const p = viennaParts(ms)
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}`
}

export function startOfDayMs(ms: number): number {
  const p = viennaParts(ms)
  const target = Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0)
  let m = target
  for (let i = 0; i < 4; i++) m = target - viennaParts(m).offsetMinutes * 60_000
  return m
}

export function isExcluded(processName: string, title: string, exclude: string[]): boolean {
  const proc = processName.replace(/\.exe$/i, '').toLowerCase()
  for (const raw of exclude) {
    const entry = raw.trim()
    if (entry === '') continue
    if (entry.toLowerCase().startsWith('title:')) {
      const pattern = entry.slice('title:'.length).trim().toLowerCase()
      if (pattern !== '' && title.toLowerCase().includes(pattern)) return true
    } else {
      const candidate = entry.replace(/\.exe$/i, '').toLowerCase()
      if (candidate !== '' && candidate === proc) return true
    }
  }
  return false
}

const HOUR_MS = 3_600_000

/** First Vienna midnight strictly after `ms`. */
function nextMidnightMs(ms: number): number {
  return startOfDayMs(startOfDayMs(ms) + 25 * HOUR_MS)
}

/** Split [startMs, endMs) at every Vienna midnight it crosses (multi-day gaps included). */
export function splitAtMidnights(startMs: number, endMs: number): [number, number][] {
  const pieces: [number, number][] = []
  if (endMs <= startMs) return pieces
  let cur = startMs
  for (let i = 0; i < 1000; i++) {
    const next = nextMidnightMs(cur)
    if (next >= endMs) {
      pieces.push([cur, endMs])
      return pieces
    }
    pieces.push([cur, next])
    cur = next
  }
  pieces.push([cur, endMs])
  return pieces
}

export class TitoEngine {
  private readonly dataRoot: string
  private readonly device: string
  private exclude: string[]
  private readonly probeIntervalMs: number
  private readonly flushIntervalMs: number
  private readonly idleThresholdMs: number
  private readonly probe: TitoEngineOptions['probe']
  private readonly now: () => number
  private readonly onState: ((state: TitoState) => void) | undefined
  private readonly writeSampleOverride: ((sample: TitoSample) => Promise<void>) | undefined

  private currentState: TitoState = 'running'

  private lastSeenMs: number | undefined
  private current: OpenSegment | null = null
  private timers: ReturnType<typeof setInterval>[] = []
  private stopped = false
  private started = false
  private probing = false
  private pendingWrites = new Set<Promise<void>>()

  constructor(opts: TitoEngineOptions) {
    this.dataRoot = opts.dataRoot
    this.device = opts.device
    this.exclude = [...(opts.exclude ?? [])]
    this.probeIntervalMs = opts.probeIntervalMs ?? 5000
    this.flushIntervalMs = opts.flushIntervalMs ?? 60_000
    this.idleThresholdMs = opts.idleThresholdMs ?? 3 * 60 * 1000
    this.probe = opts.probe
    this.now = opts.now ?? (() => Date.now())
    this.onState = opts.onState
    this.writeSampleOverride = opts.writeSample
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.currentState = 'running'
    this.onState?.(this.currentState)
    if (this.probe && this.probeIntervalMs > 0) {
      this.timers.push(setInterval(() => void this.tickProbe(), this.probeIntervalMs))
    }
    if (this.flushIntervalMs > 0) {
      this.timers.push(setInterval(() => void this.flush(), this.flushIntervalMs))
    }
  }

  state(): TitoState {
    return this.currentState
  }

  setExclude(exclude: string[]): void {
    this.exclude = [...exclude]
  }

  async handleProbe(result: ProbeResult, nowMs?: number): Promise<void> {
    if (this.currentState !== 'running' || this.stopped) return
    const when = nowMs ?? this.now()
    // Sleep/hibernate: no probe for a long time means the PC was not in use. End the open segment at the last
    // evidence instead of stretching it over the gap.
    await this.closeAfterGap(when)
    this.lastSeenMs = when

    // No foreground window: close what is open and record nothing until a window appears.
    if (result.process === '') {
      await this.swap(null, when)
      return
    }

    const idle = result.idleMs >= this.idleThresholdMs
    const title = isExcluded(result.process, result.title, this.exclude) ? 'excluded' : result.title
    const key = `${result.process}\u0000${title}\u0000${idle}`
    const cur = this.current
    if (cur && cur.key === key) {
      if (viennaDate(cur.startMs) === viennaDate(when)) return
      // Same activity across midnight: write the finished days, keep the open segment from today's midnight.
      const mid = startOfDayMs(when)
      await this.swap({ ...cur, startMs: mid }, mid)
      return
    }
    await this.swap({ process: result.process, title, idle, key, startMs: when }, when)
  }

  pause(): void {
    if (this.currentState !== 'running') return
    this.currentState = 'paused'
    void this.swap(null, this.now()).catch(() => {})
    this.onState?.(this.currentState)
  }

  resume(): void {
    if (this.currentState !== 'paused') return
    this.currentState = 'running'
    this.onState?.(this.currentState)
  }

  async flush(): Promise<void> {
    if (this.currentState !== 'running' || this.stopped || !this.current) return
    const now = this.now()
    if (await this.closeAfterGap(now)) return
    await this.swap({ ...this.current, startMs: now }, now)
  }

  /** Largest probe gap still treated as continuous use (3 probe intervals, at least 30 s). */
  private gapLimitMs(): number {
    return Math.max(30_000, 3 * this.probeIntervalMs)
  }

  /** If the last probe is older than the gap limit, close the open segment there. Returns true if it closed one. */
  private async closeAfterGap(nowMs: number): Promise<boolean> {
    // Only with a live probe: then a missing probe really means the PC was asleep (manual-feed tests are sparse).
    if (!this.probe || this.probeIntervalMs <= 0) return false
    if (!this.current || this.lastSeenMs === undefined || nowMs - this.lastSeenMs <= this.gapLimitMs()) return false
    const end = Math.max(this.current.startMs, this.lastSeenMs)
    await this.swap(null, end)
    return true
  }

  async stop(): Promise<void> {
    if (!this.stopped) {
      this.stopped = true
      for (const t of this.timers) clearInterval(t)
      this.timers = []
      await this.swap(null, this.now()).catch(() => {})
      while (this.pendingWrites.size > 0) await Promise.allSettled([...this.pendingWrites])
    }
    this.currentState = 'stopped'
    this.onState?.(this.currentState)
  }

  /** Replace the open segment synchronously, then write out the old one (split at midnights). */
  private async swap(next: OpenSegment | null, endMs: number): Promise<void> {
    const old = this.current
    this.current = next
    if (!old) return
    for (const [from, to] of splitAtMidnights(old.startMs, endMs)) {
      await this.track(
        this.writeSample({
          device: this.device,
          process: old.process,
          title: old.title,
          start: formatVienna(from),
          end: formatVienna(to),
          idle: old.idle,
        }),
      )
    }
  }

  private writeSample(sample: TitoSample): Promise<void> {
    return this.writeSampleOverride ? this.writeSampleOverride(sample) : this.defaultWrite(sample)
  }

  private async defaultWrite(sample: TitoSample): Promise<void> {
    const dir = path.join(this.dataRoot, 'tito', this.device)
    await fs.mkdir(dir, { recursive: true })
    const file = path.join(dir, `${viennaDate(Date.parse(sample.start))}.jsonl`)
    await fs.appendFile(file, `${JSON.stringify(sample)}\n`, 'utf8')
  }

  private track(p: Promise<void>): Promise<void> {
    this.pendingWrites.add(p)
    const done = (): void => void this.pendingWrites.delete(p)
    p.then(done, done)
    return p
  }

  private async tickProbe(): Promise<void> {
    if (this.probing || this.stopped || !this.probe) return
    this.probing = true
    try {
      // Always drain the probe so results seen while paused are discarded, not queued.
      const r = await this.probe()
      if (r && this.currentState === 'running') await this.handleProbe(r)
    } catch {
      // ignore probe errors
    } finally {
      this.probing = false
    }
  }
}

export function createTitoEngine(opts: TitoEngineOptions): TitoEngine {
  return new TitoEngine(opts)
}
