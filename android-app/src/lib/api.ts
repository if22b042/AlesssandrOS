/** Client of the PC phone-sync server (`/v1/...`). Pure of the platform: `fetch` is injected. */

export type ApiErrorKind = 'offline' | 'unauthorized' | 'rate-limited' | 'invalid' | 'server'

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

export interface PhoneBlock {
  id: string
  title: string
  start: string
  end: string
  day: 'today' | 'tomorrow'
  kind: string
  status: string
  goal?: string
  location?: string
}

export interface AlarmSuggestion {
  time: string
  text: string
  firstBlockTitle: string
  firstBlockStart: string
  cutsSleep: boolean
  sleepMinutes?: number
}

export interface TodayResponse {
  date: string
  tomorrow: string
  generatedAt: string
  blocks: PhoneBlock[]
  next: PhoneBlock | null
  alarm: AlarmSuggestion | null
}

export interface Change {
  type: string
  id: string
  updated: string
  data: Record<string, unknown>
  body?: string
}

export interface ChangesResponse {
  cursor: string
  more: boolean
  changes: Change[]
}

export interface CaptureResult {
  ok: boolean
  message: string
  summary?: string
  needsConfirmation?: boolean
  commandId?: string | null
}

export interface LiftSet {
  exercise: string
  reps: number
  weightKg: number
}
export interface RunSplit {
  distanceKm: number
  durationSec: number
}
export interface WorkoutPayload {
  id?: string
  sport: 'lifting' | 'running' | 'other'
  title: string
  start: string
  durationMin?: number
  sets?: LiftSet[]
  splits?: RunSplit[]
}

export interface UsageEntry {
  package: string
  label?: string
  minutes: number
}
export interface UsagePayload {
  date: string
  device?: string
  entries: UsageEntry[]
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number
  ok: boolean
  json(): Promise<unknown>
}>

export interface ClientOptions {
  baseUrl: string
  token?: string | null
  fetch?: FetchLike
  timeoutMs?: number
}

export class PcClient {
  private readonly fetcher: FetchLike
  private readonly timeoutMs: number

  constructor(private readonly options: ClientOptions) {
    this.fetcher = options.fetch ?? ((url, init) => fetch(url, init as RequestInit))
    this.timeoutMs = options.timeoutMs ?? 8000
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = {}
    if (auth) {
      if (!this.options.token) throw new ApiError('unauthorized', 'This phone is not paired yet')
      headers['Authorization'] = `Bearer ${this.options.token}`
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    let response: Awaited<ReturnType<FetchLike>>
    try {
      response = await this.fetcher(`${this.options.baseUrl}${path}`, {
        method,
        headers,
        signal: controller.signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch {
      throw new ApiError('offline', 'The PC cannot be reached')
    } finally {
      clearTimeout(timer)
    }
    let json: unknown = null
    try {
      json = await response.json()
    } catch {
      json = null
    }
    if (response.ok) return json as T
    const message = typeof (json as { error?: unknown } | null)?.error === 'string' ? (json as { error: string }).error : 'The PC refused the request'
    if (response.status === 401) throw new ApiError('unauthorized', message, 401)
    if (response.status === 429) throw new ApiError('rate-limited', message, 429)
    if (response.status >= 500) throw new ApiError('server', message, response.status)
    throw new ApiError('invalid', message, response.status)
  }

  ping(): Promise<{ app: string; version: number }> {
    return this.request('GET', '/v1/ping', undefined, false)
  }
  pair(code: string, name: string): Promise<{ token: string; deviceId: string }> {
    return this.request('POST', '/v1/pair', { code: code.trim(), name }, false)
  }
  today(): Promise<TodayResponse> {
    return this.request('GET', '/v1/today')
  }
  changes(since: string | null, limit = 500): Promise<ChangesResponse> {
    const q = new URLSearchParams({ limit: String(limit) })
    if (since) q.set('since', since)
    return this.request('GET', `/v1/changes?${q.toString()}`)
  }
  capture(line: string, opts: { confirm?: boolean; requestId?: string } = {}): Promise<CaptureResult> {
    return this.request('POST', '/v1/capture', {
      line,
      ...(opts.confirm ? { confirm: true } : {}),
      ...(opts.requestId ? { requestId: opts.requestId } : {}),
    })
  }
  thought(text: string, requestId?: string): Promise<CaptureResult> {
    return this.request('POST', '/v1/thoughts', { text, ...(requestId ? { requestId } : {}) })
  }
  workout(workout: WorkoutPayload): Promise<{ ok: boolean; id: string; duplicate: boolean }> {
    return this.request('POST', '/v1/workouts', workout)
  }
  usage(usage: UsagePayload): Promise<{ ok: boolean; date: string; packages: number }> {
    return this.request('POST', '/v1/usage', usage)
  }
}
