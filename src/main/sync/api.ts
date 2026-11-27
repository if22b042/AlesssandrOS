/**
 * Owner: P8. The JSON endpoints of the phone-sync server (`/v1/...`). Pure of HTTP: a request in, a status and a body out.
 * The caller has already checked the device token. Payloads are validated with zod; messages name fields, never values.
 */
import { join } from 'node:path'
import { ulid } from 'ulid'
import { z } from 'zod'
import { addDays, viennaIso, viennaWallClock } from '../../shared/command/vienna'
import { concreteBlocks } from '../../shared/rituals'
import {
  isoDateSchema,
  isoDateTimeSchema,
  liftSetSchema,
  runSplitSchema,
  ulidSchema,
  type Block,
  type Constraint,
  type EntityType,
  type Workout,
} from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { readFileOrNull, viennaDay, writeFileAtomic } from '../wiring/util'
import type { PhoneCapture } from './capture'

export interface ApiRequest {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
}
export interface ApiResponse {
  status: number
  body: unknown
}

export interface PhoneApiDeps {
  store: DataStore
  dataRoot: string
  capture: PhoneCapture
  now: () => Date
}

/** Entities the phone may read. Mail, reviews, feedback, suggestions, quiz cards and settings never leave the PC. */
export const PHONE_TYPES: readonly EntityType[] = ['block', 'milestone', 'goal', 'recurring-task', 'thought', 'command', 'workout']
export const MAX_CHANGES = 500
/** Morning alarm = first block minus this many minutes (same rule as the evening ritual). */
export const ALARM_LEAD_MIN = 60

const captureSchema = z.strictObject({
  line: z.string().trim().min(1).max(2000),
  confirm: z.boolean().optional(),
  requestId: z.string().min(1).max(64).optional(),
})
const thoughtSchema = z.strictObject({
  text: z.string().trim().min(1).max(2000),
  requestId: z.string().min(1).max(64).optional(),
})
const workoutSchema = z.strictObject({
  id: ulidSchema.optional(),
  sport: z.enum(['lifting', 'running', 'other']),
  title: z.string().trim().min(1).max(120),
  start: isoDateTimeSchema,
  durationMin: z.number().positive().max(1440).optional(),
  goal: z.string().max(80).optional(),
  sets: z.array(liftSetSchema).max(300).default([]),
  splits: z.array(runSplitSchema).max(300).default([]),
})
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/
const usageSchema = z.strictObject({
  date: isoDateSchema,
  device: z.string().trim().min(1).max(60).optional(),
  entries: z
    .array(
      z.strictObject({
        package: z.string().max(200).regex(PACKAGE),
        label: z.string().trim().max(80).optional(),
        minutes: z.number().min(0).max(1440),
      }),
    )
    .max(500),
})

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message)
  }
}

function parse<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const result = schema.safeParse(body)
  if (result.success) return result.data
  const fields = result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`)
  throw new HttpError(400, 'Invalid request', { fields })
}

export interface PhoneBlock {
  id: string
  title: string
  start: string
  end: string
  day: 'today' | 'tomorrow'
  kind: Block['kind']
  status: Block['status']
  goal?: string
  location?: string
}

export interface AlarmSuggestion {
  /** ISO 8601 with offset. */
  time: string
  /** Vienna wall clock HH:MM. */
  text: string
  firstBlockTitle: string
  firstBlockStart: string
  /** The alarm falls before the sleep window ends. */
  cutsSleep: boolean
  sleepMinutes?: number
}

const toMin = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const isoWeekday = (date: string): number => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1

/** The suggestion from the evening ritual: first block of `date` minus 60 min, checked against the night's sleep window. */
export function alarmFor(blocks: Block[], constraints: Constraint[], date: string, today: string): AlarmSuggestion | null {
  const first = blocks.filter((b) => b.status !== 'cancelled' && viennaDay(b.start) === date).sort((a, b) => a.start.localeCompare(b.start))[0]
  if (!first) return null
  const alarmMs = Date.parse(first.start) - ALARM_LEAD_MIN * 60_000
  const wall = viennaWallClock(alarmMs)
  const suggestion: AlarmSuggestion = {
    time: viennaIso(wall.date, wall.time),
    text: wall.time,
    firstBlockTitle: first.title,
    firstBlockStart: first.start,
    cutsSleep: false,
  }
  const sleep = constraints.find((c) => c.kind === 'sleep' && c.weekdays.includes(isoWeekday(today)))
  if (sleep) {
    const start = toMin(sleep.startTime)
    const length = (((toMin(sleep.endTime) - start) % 1440) + 1440) % 1440 || 1440
    const alarmMin = toMin(wall.time)
    const slept = (((alarmMin - start) % 1440) + 1440) % 1440
    suggestion.cutsSleep = slept < length
    suggestion.sleepMinutes = slept
  }
  return suggestion
}

export class PhoneApi {
  private readonly seen = new Map<string, unknown>()

  constructor(private readonly deps: PhoneApiDeps) {}

  async handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      return await this.route(req)
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) } }
      return { status: 500, body: { error: 'Something went wrong on the PC' } }
    }
  }

  private async route(req: ApiRequest): Promise<ApiResponse> {
    const { method, path } = req
    const only = (m: string): void => {
      if (method !== m) throw new HttpError(405, 'Method not allowed')
    }
    switch (path) {
      case '/v1/today':
        only('GET')
        return { status: 200, body: await this.today() }
      case '/v1/changes':
        only('GET')
        return { status: 200, body: await this.changes(req.query) }
      case '/v1/capture': {
        only('POST')
        const body = parse(captureSchema, req.body)
        return { status: 200, body: await this.once(body.requestId, () => this.deps.capture.capture(body.line, body.confirm === true)) }
      }
      case '/v1/thoughts': {
        only('POST')
        const body = parse(thoughtSchema, req.body)
        return { status: 200, body: await this.once(body.requestId, () => this.deps.capture.thought(body.text)) }
      }
      case '/v1/workouts':
        only('POST')
        return { status: 200, body: await this.workout(parse(workoutSchema, req.body)) }
      case '/v1/usage':
        only('POST')
        return { status: 200, body: await this.usage(parse(usageSchema, req.body)) }
      default:
        throw new HttpError(404, 'Not found')
    }
  }

  /** A retried request (the phone lost the answer) gets the first answer back instead of running twice. */
  private async once<T>(requestId: string | undefined, run: () => Promise<T>): Promise<T> {
    if (requestId === undefined) return run()
    if (this.seen.has(requestId)) return this.seen.get(requestId) as T
    const result = await run()
    this.seen.set(requestId, result)
    if (this.seen.size > 200) this.seen.delete(this.seen.keys().next().value as string)
    return result
  }

  private async today(): Promise<unknown> {
    const now = this.deps.now()
    const today = viennaDay(now)
    const tomorrow = addDays(today, 1)
    const all = (await this.deps.store.list('block')).map((f) => f.frontmatter)
    const concrete = concreteBlocks(all, today, tomorrow)
      .filter((b) => b.status !== 'cancelled' && b.allDay !== true)
      .filter((b) => {
        const d = viennaDay(b.start)
        return d === today || d === tomorrow
      })
      .sort((a, b) => a.start.localeCompare(b.start))
    const blocks: PhoneBlock[] = concrete.map((b) => ({
      id: b.id,
      title: b.title,
      start: b.start,
      end: b.end,
      day: viennaDay(b.start) === today ? 'today' : 'tomorrow',
      kind: b.kind,
      status: b.status,
      ...(b.goal ? { goal: b.goal } : {}),
      ...(b.location ? { location: b.location } : {}),
    }))
    const nowMs = now.getTime()
    const next = blocks.find((b) => Date.parse(b.end) > nowMs && b.status === 'planned') ?? null
    const constraints = (await this.deps.store.list('constraint')).map((f) => f.frontmatter)
    return { date: today, tomorrow, generatedAt: now.toISOString(), blocks, next, alarm: alarmFor(concrete, constraints, tomorrow, today) }
  }

  private async changes(query: URLSearchParams): Promise<unknown> {
    const sinceText = query.get('since')
    let since = 0
    if (sinceText !== null && sinceText !== '') {
      since = Date.parse(sinceText)
      if (Number.isNaN(since)) throw new HttpError(400, 'Invalid request', { fields: ['since: invalid_date'] })
    }
    const rawLimit = query.get('limit')
    const limit = Math.min(MAX_CHANGES, Math.max(1, rawLimit !== null && /^\d{1,4}$/.test(rawLimit) ? Number(rawLimit) : MAX_CHANGES))
    const rows: { type: EntityType; ms: number; updated: string; data: unknown; body: string }[] = []
    for (const type of PHONE_TYPES) {
      for (const file of await this.deps.store.list(type)) {
        const ms = Date.parse(file.frontmatter.updated)
        if (ms >= since) rows.push({ type, ms, updated: file.frontmatter.updated, data: file.frontmatter, body: file.body })
      }
    }
    rows.sort((a, b) => a.ms - b.ms || String((a.data as { id: string }).id).localeCompare(String((b.data as { id: string }).id)))
    let end = Math.min(limit, rows.length)
    // Never split entities that share one timestamp across two pages: the next page starts after that timestamp.
    while (end < rows.length && end > 0 && rows[end]?.ms === rows[end - 1]?.ms) end += 1
    // The cursor is inclusive (the store stamps whole seconds, so a later write can share the cursor's second); the
    // phone upserts by id, so an entity delivered twice is harmless. If a page would only repeat the cursor's own
    // second, it moves on to the next second so paging always progresses.
    if (since > 0 && end > 0 && end < rows.length && rows[end - 1]?.ms === since) {
      const stuck = rows[end]?.ms
      while (end < rows.length && rows[end]?.ms === stuck) end += 1
    }
    const page = rows.slice(0, end)
    const last = page[page.length - 1]
    return {
      cursor: last ? last.updated : (sinceText ?? ''),
      more: end < rows.length,
      changes: page.map((r) => ({ type: r.type, id: (r.data as { id: string }).id, updated: r.updated, data: r.data, ...(r.body ? { body: r.body } : {}) })),
    }
  }

  private async workout(input: z.infer<typeof workoutSchema>): Promise<unknown> {
    const id = input.id ?? ulid()
    const existing = await this.deps.store.read('workout', id)
    if (existing) return { ok: true, id, duplicate: true }
    const stamp = this.deps.now().toISOString()
    const frontmatter: Workout = {
      id,
      type: 'workout',
      created: stamp,
      updated: stamp,
      device: 'phone',
      sport: input.sport,
      title: input.title,
      start: input.start,
      sets: input.sets,
      splits: input.splits,
      private: true,
      ...(input.durationMin !== undefined ? { durationMin: input.durationMin } : {}),
      ...(input.goal ? { goal: input.goal } : {}),
    }
    await this.deps.store.write({ frontmatter, body: '' })
    return { ok: true, id, duplicate: false }
  }

  /** Phone screen time of one day: tito/phone/<date>.jsonl, merged by package (the newest upload wins). Private. */
  private async usage(input: z.infer<typeof usageSchema>): Promise<unknown> {
    const file = join(this.deps.dataRoot, 'tito', 'phone', `${input.date}.jsonl`)
    const byPackage = new Map<string, { date: string; package: string; label?: string; minutes: number; device: string }>()
    for (const line of (await readFileOrNull(file))?.split('\n') ?? []) {
      if (line.trim() === '') continue
      try {
        const row = JSON.parse(line) as { package?: unknown; date: string; label?: string; minutes: number; device: string }
        if (typeof row.package === 'string') byPackage.set(row.package, row as never)
      } catch {
        // a damaged line is dropped; the next upload rewrites the day
      }
    }
    const device = input.device ?? 'phone'
    for (const e of input.entries) {
      byPackage.set(e.package, { date: input.date, package: e.package, ...(e.label ? { label: e.label } : {}), minutes: Math.round(e.minutes * 10) / 10, device })
    }
    const rows = [...byPackage.values()].sort((a, b) => a.package.localeCompare(b.package))
    await writeFileAtomic(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    return { ok: true, date: input.date, packages: rows.length }
  }
}
