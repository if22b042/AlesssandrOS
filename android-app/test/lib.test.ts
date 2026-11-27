import { describe, expect, it } from 'vitest'
import { isPairingCode, normalizeAddress } from '../src/lib/address'
import { ApiError, PcClient, type FetchLike } from '../src/lib/api'
import { newUlid } from '../src/lib/id'
import { MAX_QUEUE, OfflineQueue, QueueFullError, submitOrQueue } from '../src/lib/queue'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/lib/settings'
import { memoryStore } from '../src/lib/storage'
import { applyChanges, cachedThoughts, cachedToday, runSync, type AlarmPort, type UsagePort } from '../src/lib/sync'
import { buildWorkout, parseDurationSec } from '../src/lib/workout'

type Call = { url: string; method: string; body: unknown; auth: string | undefined }
type Reply = { status: number; json?: unknown } | 'offline'

/** A fake PC: routes by "METHOD path" and records calls. */
function fakePc(routes: Record<string, Reply | (() => Reply)>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = []
  const fetch: FetchLike = async (url, init) => {
    const path = url.replace('http://192.168.1.20:47831', '')
    const method = init?.method ?? 'GET'
    calls.push({ url: path, method, body: init?.body ? JSON.parse(init.body) : undefined, auth: init?.headers?.['Authorization'] })
    const key = `${method} ${path.split('?')[0]}`
    const entry = routes[key]
    const reply = typeof entry === 'function' ? entry() : entry
    if (reply === undefined || reply === 'offline') throw new TypeError('network down')
    return { status: reply.status, ok: reply.status < 400, json: async () => reply.json ?? {} }
  }
  return { fetch, calls }
}

const client = (fetch: FetchLike, token: string | null = 'tok'): PcClient => new PcClient({ baseUrl: 'http://192.168.1.20:47831', token, fetch, timeoutMs: 500 })

describe('address', () => {
  it('accepts only private, Tailscale and ts.net hosts and fills the default port', () => {
    expect(normalizeAddress('192.168.1.20')).toBe('http://192.168.1.20:47831')
    expect(normalizeAddress(' http://10.0.0.7:5000/ ')).toBe('http://10.0.0.7:5000')
    expect(normalizeAddress('100.101.102.103')).toBe('http://100.101.102.103:47831')
    expect(normalizeAddress('172.20.1.1:1234')).toBe('http://172.20.1.1:1234')
    expect(normalizeAddress('MyPC.tail1234.ts.net')).toBe('http://mypc.tail1234.ts.net:47831')
  })
  it('refuses public hosts, paths, credentials and bad ports', () => {
    for (const bad of ['8.8.8.8', 'example.com', '192.168.1.20/x', 'user@192.168.1.20', '192.168.1.20:0', '192.168.1.20:99999', '', '172.32.0.1', '100.128.0.1', '0.0.0.0', 'https://192.168.1.20']) {
      expect(normalizeAddress(bad)).toBeNull()
    }
  })
  it('checks the pairing code', () => {
    expect(isPairingCode('012345')).toBe(true)
    expect(isPairingCode('12345')).toBe(false)
    expect(isPairingCode('12345a')).toBe(false)
  })
})

describe('PcClient', () => {
  it('sends the bearer token and parses answers', async () => {
    const pc = fakePc({ 'GET /v1/today': { status: 200, json: { date: '2026-11-26', blocks: [] } } })
    expect(await client(pc.fetch).today()).toMatchObject({ date: '2026-11-26' })
    expect(pc.calls[0]?.auth).toBe('Bearer tok')
  })
  it('sends no token to ping and pair', async () => {
    const pc = fakePc({ 'GET /v1/ping': { status: 200, json: { app: 'alessandros', version: 1 } }, 'POST /v1/pair': { status: 200, json: { token: 't', deviceId: 'd' } } })
    const c = client(pc.fetch, null)
    await c.ping()
    expect(await c.pair('123456', 'Pixel')).toEqual({ token: 't', deviceId: 'd' })
    expect(pc.calls.every((x) => x.auth === undefined)).toBe(true)
    expect(pc.calls[1]?.body).toEqual({ code: '123456', name: 'Pixel' })
  })
  it('maps failures to error kinds', async () => {
    const kind = async (reply: Reply): Promise<string> => {
      try {
        await client(fakePc({ 'GET /v1/today': reply }).fetch).today()
        return 'none'
      } catch (e) {
        return e instanceof ApiError ? e.kind : 'other'
      }
    }
    expect(await kind('offline')).toBe('offline')
    expect(await kind({ status: 401, json: { error: 'no' } })).toBe('unauthorized')
    expect(await kind({ status: 429 })).toBe('rate-limited')
    expect(await kind({ status: 400, json: { error: 'bad' } })).toBe('invalid')
    expect(await kind({ status: 500 })).toBe('server')
  })
  it('refuses to call an authenticated endpoint without a token', async () => {
    await expect(client(fakePc({}).fetch, null).today()).rejects.toMatchObject({ kind: 'unauthorized' })
  })
  it('encodes the changes cursor', async () => {
    const pc = fakePc({ 'GET /v1/changes': { status: 200, json: { cursor: '', more: false, changes: [] } } })
    await client(pc.fetch).changes('2026-11-26T10:00:00+01:00', 50)
    expect(pc.calls[0]?.url).toBe('/v1/changes?limit=50&since=2026-11-26T10%3A00%3A00%2B01%3A00')
  })
})

describe('ids', () => {
  it('makes 26-character Crockford ULIDs that sort by time', () => {
    const a = newUlid(1_700_000_000_000, () => 0.1)
    const b = newUlid(1_700_000_001_000, () => 0.1)
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(a < b).toBe(true)
  })
})

describe('OfflineQueue', () => {
  const ok = { status: 200, json: { ok: true, message: 'Saved' } }

  it('keeps items when the PC is off and sends them in order later, each with its id', async () => {
    const kv = memoryStore()
    let n = 0
    const q = new OfflineQueue(kv, () => new Date('2026-11-26T10:00:00Z'), () => `id${++n}`)
    q.add('capture', 'dentist', 'dentist tomorrow 9:00')
    q.add('thought', 'idea', 'an idea')
    expect(q.size()).toBe(2)
    const off = await q.flush(client(fakePc({}).fetch))
    expect(off).toMatchObject({ sent: 0, remaining: 2, stopped: 'offline' })

    const pc = fakePc({ 'POST /v1/capture': ok, 'POST /v1/thoughts': ok })
    const done = await q.flush(client(pc.fetch))
    expect(done).toMatchObject({ sent: 2, remaining: 0, stopped: null })
    expect(pc.calls.map((c) => c.body)).toEqual([
      { line: 'dentist tomorrow 9:00', requestId: 'id1' },
      { text: 'an idea', requestId: 'id2' },
    ])
    expect(new OfflineQueue(kv).size()).toBe(0)
  })

  it('stops at the first unreachable PC and keeps the rest in order', async () => {
    const q = new OfflineQueue(memoryStore(), undefined, (() => { let n = 0; return () => `i${++n}` })())
    q.add('thought', 'a', 'a')
    q.add('thought', 'b', 'b')
    let calls = 0
    const pc = fakePc({ 'POST /v1/thoughts': () => (++calls === 1 ? { status: 200, json: { ok: true, message: 'ok' } } : 'offline') })
    const r = await q.flush(client(pc.fetch))
    expect(r).toMatchObject({ sent: 1, remaining: 1, stopped: 'offline' })
    expect(q.list().map((i) => i.payload)).toEqual(['b'])
  })

  it('drops items the PC refuses as invalid and reports them', async () => {
    const q = new OfflineQueue(memoryStore())
    q.add('thought', 'x', 'x')
    const pc = fakePc({ 'POST /v1/thoughts': { status: 400, json: { error: 'Invalid request' } } })
    const r = await q.flush(client(pc.fetch))
    expect(r.rejected).toEqual([{ label: 'x', message: 'Invalid request' }])
    expect(q.size()).toBe(0)
  })

  it('stops on a lost pairing and keeps everything', async () => {
    const q = new OfflineQueue(memoryStore())
    q.add('thought', 'x', 'x')
    const r = await q.flush(client(fakePc({ 'POST /v1/thoughts': { status: 401, json: { error: 'no' } } }).fetch))
    expect(r.stopped).toBe('unauthorized')
    expect(q.size()).toBe(1)
  })

  it('holds a capture the PC wants confirmed, then confirms it on request', async () => {
    const q = new OfflineQueue(memoryStore(), undefined, () => 'h1')
    q.add('capture', 'dentist', 'dentist tomorrow 9:00')
    const pc = fakePc({ 'POST /v1/capture': { status: 200, json: { ok: false, needsConfirmation: true, summary: 'New block: Dentist, tomorrow 09:00', message: 'Confirm to save' } } })
    const r = await q.flush(client(pc.fetch))
    expect(r).toMatchObject({ sent: 0, held: 1, remaining: 0 })
    expect(q.held()).toEqual([{ id: 'h1', line: 'dentist tomorrow 9:00', summary: 'New block: Dentist, tomorrow 09:00' }])
    const confirm = fakePc({ 'POST /v1/capture': { status: 200, json: { ok: true, message: 'Block saved' } } })
    expect((await q.confirmHeld('h1', client(confirm.fetch))).ok).toBe(true)
    expect(confirm.calls[0]?.body).toMatchObject({ confirm: true })
    expect(q.held()).toEqual([])
  })

  it('gives a workout its id so a repeat is ignored by the PC', () => {
    const q = new OfflineQueue(memoryStore(), undefined, () => 'W1')
    const item = q.add('workout', 'Run', { sport: 'running', title: 'Run', start: '2026-11-26T07:00:00+01:00' })
    expect(item.payload).toMatchObject({ id: 'W1' })
  })

  it('refuses more than the cap', () => {
    const q = new OfflineQueue(memoryStore())
    for (let i = 0; i < MAX_QUEUE; i++) q.add('thought', 't', 't')
    expect(() => q.add('thought', 't', 't')).toThrow(QueueFullError)
  })

  it('submitOrQueue sends now when the PC answers and queues when it does not', async () => {
    const q = new OfflineQueue(memoryStore())
    const now = await submitOrQueue(q, client(fakePc({ 'POST /v1/thoughts': ok }).fetch), 'thought', 't', 'hello')
    expect(now).toMatchObject({ queued: false, result: { ok: true } })
    expect(q.size()).toBe(0)
    const later = await submitOrQueue(q, client(fakePc({}).fetch), 'thought', 't', 'hello')
    expect(later.queued).toBe(true)
    expect(q.size()).toBe(1)
    const unpaired = await submitOrQueue(q, null, 'capture', 'c', 'x')
    expect(unpaired.queued).toBe(true)
    expect(q.size()).toBe(2)
  })
})

describe('settings', () => {
  it('starts with the alarm and usage off and keeps patches', () => {
    const kv = memoryStore()
    expect(loadSettings(kv)).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS.alarmFromPlan).toBe(false)
    saveSettings(kv, { alarmFromPlan: true })
    expect(loadSettings(kv)).toMatchObject({ alarmFromPlan: true, usageUpload: false })
  })
})

describe('runSync', () => {
  const NOW = new Date('2026-11-26T20:00:00+01:00')
  const today = {
    date: '2026-11-26',
    tomorrow: '2026-11-27',
    generatedAt: NOW.toISOString(),
    blocks: [],
    next: null,
    alarm: { time: '2026-11-27T06:30:00+01:00', text: '06:30', firstBlockTitle: 'Gym', firstBlockStart: '2026-11-27T07:30:00+01:00', cutsSleep: false },
  }
  const routes = {
    'GET /v1/today': { status: 200, json: today },
    'GET /v1/changes': {
      status: 200,
      json: { cursor: '2026-11-26T19:00:00+01:00', more: false, changes: [{ type: 'thought', id: 'T', updated: 'u', data: { date: '2026-11-26', thoughts: ['a', 'b'] } }] },
    },
    'POST /v1/usage': { status: 200, json: { ok: true } },
  } as const

  function ports(): { alarm: AlarmPort; usage: UsagePort; alarms: unknown[]; asked: string[] } {
    const alarms: unknown[] = []
    const asked: string[] = []
    return {
      alarms,
      asked,
      alarm: { set: async (a) => void alarms.push(a) },
      usage: { hasAccess: async () => true, daily: async (d) => (asked.push(d), [{ package: 'com.a.b', minutes: 12 }]) },
    }
  }

  it('does not touch the alarm until the user switched it on', async () => {
    const p = ports()
    const kv = memoryStore()
    const r = await runSync({ client: client(fakePc(routes).fetch), queue: new OfflineQueue(kv), kv, settings: DEFAULT_SETTINGS, alarm: p.alarm, usage: p.usage, now: () => NOW })
    expect(r.status).toBe('ok')
    expect(p.alarms).toEqual([])
    expect(r.alarmSet).toBeNull()
    expect(cachedToday(kv)?.date).toBe('2026-11-26')
    expect(cachedThoughts(kv)).toEqual({ '2026-11-26': ['a', 'b'] })
    expect(kv.get('aos.cursor')).toBe('2026-11-26T19:00:00+01:00')
  })

  it('sets the alarm once per suggestion when enabled', async () => {
    const p = ports()
    const kv = memoryStore()
    const deps = { client: client(fakePc(routes).fetch), queue: new OfflineQueue(kv), kv, settings: { ...DEFAULT_SETTINGS, alarmFromPlan: true }, alarm: p.alarm, usage: p.usage, now: () => NOW }
    const first = await runSync(deps)
    expect(first.alarmSet).toBe('2026-11-27T06:30:00+01:00')
    await runSync(deps)
    expect(p.alarms).toEqual([{ time: '2026-11-27T06:30:00+01:00', label: 'Gym', mode: 'manager' }])
  })

  it('skips an alarm that is already in the past', async () => {
    const p = ports()
    const kv = memoryStore()
    await runSync({ client: client(fakePc(routes).fetch), queue: new OfflineQueue(kv), kv, settings: { ...DEFAULT_SETTINGS, alarmFromPlan: true }, alarm: p.alarm, usage: p.usage, now: () => new Date('2026-11-27T08:00:00+01:00') })
    expect(p.alarms).toEqual([])
  })

  it('uploads yesterday and today once usage is enabled and granted, only today afterwards', async () => {
    const p = ports()
    const kv = memoryStore()
    const pc = fakePc(routes)
    const deps = { client: client(pc.fetch), queue: new OfflineQueue(kv), kv, settings: { ...DEFAULT_SETTINGS, usageUpload: true }, alarm: p.alarm, usage: p.usage, now: () => NOW }
    await runSync(deps)
    expect(p.asked).toEqual(['2026-11-25', '2026-11-26'])
    p.asked.length = 0
    await runSync(deps)
    expect(p.asked).toEqual(['2026-11-26'])
    expect(pc.calls.filter((c) => c.url === '/v1/usage')).toHaveLength(3)
  })

  it('never reads usage without the user switch or the Android permission', async () => {
    const p = ports()
    const kv = memoryStore()
    await runSync({ client: client(fakePc(routes).fetch), queue: new OfflineQueue(kv), kv, settings: DEFAULT_SETTINGS, alarm: p.alarm, usage: p.usage, now: () => NOW })
    await runSync({ client: client(fakePc(routes).fetch), queue: new OfflineQueue(kv), kv, settings: { ...DEFAULT_SETTINGS, usageUpload: true }, alarm: p.alarm, usage: { hasAccess: async () => false, daily: p.usage.daily }, now: () => NOW })
    expect(p.asked).toEqual([])
  })

  it('reports an offline PC, keeps the queue and still returns the cached day', async () => {
    const p = ports()
    const kv = memoryStore()
    await runSync({ client: client(fakePc(routes).fetch), queue: new OfflineQueue(kv), kv, settings: DEFAULT_SETTINGS, alarm: p.alarm, usage: p.usage, now: () => NOW })
    const queue = new OfflineQueue(kv)
    queue.add('thought', 't', 'waiting')
    const r = await runSync({ client: client(fakePc({}).fetch), queue, kv, settings: DEFAULT_SETTINGS, alarm: p.alarm, usage: p.usage, now: () => NOW })
    expect(r.status).toBe('offline')
    expect(r.today?.date).toBe('2026-11-26')
    expect(queue.size()).toBe(1)
  })

  it('reports a lost pairing', async () => {
    const p = ports()
    const kv = memoryStore()
    const r = await runSync({ client: client(fakePc({ 'GET /v1/today': { status: 401, json: { error: 'no' } } }).fetch), queue: new OfflineQueue(kv), kv, settings: DEFAULT_SETTINGS, alarm: p.alarm, usage: p.usage, now: () => NOW })
    expect(r.status).toBe('unauthorized')
  })

  it('follows paged changes', async () => {
    const p = ports()
    const kv = memoryStore()
    let page = 0
    const pc = fakePc({
      'GET /v1/today': routes['GET /v1/today'],
      'GET /v1/changes': () =>
        ++page === 1
          ? { status: 200, json: { cursor: 'c1', more: true, changes: [{ type: 'thought', id: '1', updated: 'u', data: { date: '2026-11-25', thoughts: ['x'] } }] } }
          : { status: 200, json: { cursor: 'c2', more: false, changes: [{ type: 'thought', id: '2', updated: 'u', data: { date: '2026-11-26', thoughts: ['y'] } }] } },
    })
    await runSync({ client: client(pc.fetch), queue: new OfflineQueue(kv), kv, settings: DEFAULT_SETTINGS, alarm: p.alarm, usage: p.usage, now: () => NOW })
    expect(cachedThoughts(kv)).toEqual({ '2026-11-25': ['x'], '2026-11-26': ['y'] })
    expect(kv.get('aos.cursor')).toBe('c2')
    expect(pc.calls.filter((c) => c.url.startsWith('/v1/changes'))[1]?.url).toContain('since=c1')
  })

  it('applyChanges keeps only thoughts, upserts by day and keeps two weeks', () => {
    let cache = {}
    for (let d = 1; d <= 20; d++) cache = applyChanges(cache, [{ type: 'thought', id: String(d), updated: 'u', data: { date: `2026-11-${String(d).padStart(2, '0')}`, thoughts: [`t${d}`] } }])
    expect(Object.keys(cache)).toHaveLength(14)
    cache = applyChanges(cache, [
      { type: 'block', id: 'b', updated: 'u', data: { date: '2026-11-20', thoughts: ['no'] } },
      { type: 'thought', id: '20', updated: 'u', data: { date: '2026-11-20', thoughts: ['new'] } },
    ])
    expect((cache as Record<string, string[]>)['2026-11-20']).toEqual(['new'])
  })
})

describe('workout form', () => {
  const at = new Date('2026-11-26T17:00:00')
  it('parses durations', () => {
    expect(parseDurationSec('45')).toBe(2700)
    expect(parseDurationSec('45:30')).toBe(2730)
    expect(parseDurationSec('1:05:00')).toBe(3900)
    expect(parseDurationSec('45:75')).toBeNull()
    expect(parseDurationSec('abc')).toBeNull()
    expect(parseDurationSec('0')).toBeNull()
  })
  it('builds a lifting payload and skips empty rows', () => {
    const r = buildWorkout({ sport: 'lifting', title: 'Push', sets: [{ exercise: 'Bench press', reps: '5', weightKg: '82,5' }, { exercise: '', reps: '', weightKg: '' }, { exercise: 'Pull-up', reps: '8', weightKg: '' }] }, at)
    expect(r).toMatchObject({ ok: true, payload: { sport: 'lifting', title: 'Push', sets: [{ exercise: 'Bench press', reps: 5, weightKg: 82.5 }, { exercise: 'Pull-up', reps: 8, weightKg: 0 }] } })
    if (r.ok) expect(r.payload.start).toMatch(/^2026-11-26T17:00:00[+-]\d{2}:\d{2}$/)
  })
  it('rejects bad sets and empty workouts', () => {
    expect(buildWorkout({ sport: 'lifting', title: '', sets: [{ exercise: 'Squat', reps: '2.5', weightKg: '100' }] }, at).ok).toBe(false)
    expect(buildWorkout({ sport: 'lifting', title: '', sets: [] }, at).ok).toBe(false)
  })
  it('builds a running payload', () => {
    const r = buildWorkout({ sport: 'running', title: '', distanceKm: '10,5', duration: '52:30' }, at)
    expect(r).toMatchObject({ ok: true, payload: { sport: 'running', title: 'Run', durationMin: 53, splits: [{ distanceKm: 10.5, durationSec: 3150 }] } })
    expect(buildWorkout({ sport: 'running', title: '', distanceKm: '0', duration: '30' }, at).ok).toBe(false)
    expect(buildWorkout({ sport: 'running', title: '', distanceKm: '5', duration: 'x' }, at).ok).toBe(false)
  })
})
