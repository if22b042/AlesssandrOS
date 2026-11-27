import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PhoneApi, alarmFor } from '../../../src/main/sync/api'
import { createPhoneCapture } from '../../../src/main/sync/capture'
import { DeviceRegistry, FailureLimiter, MAX_WRONG_CODES, PAIRING_TTL_MS, hashToken } from '../../../src/main/sync/devices'
import { registerPhoneSync } from '../../../src/main/sync'
import { assertBindable, bindableAddresses, classifyAddress, isAllowedPeer } from '../../../src/main/sync/net'
import { MAX_BODY_BYTES, PhoneServer } from '../../../src/main/sync/server'
import type { Block, Constraint } from '../../../src/shared/types'
import { harness, tmpEnv, type Tmp } from '../wiring/helpers'

const NOW = new Date('2026-11-26T20:00:00Z') // Thursday 21:00 Vienna
const ULID = (n: number): string => `01HZZZZZZZZZZZZZZZZZZZZZ${String(n).padStart(2, '0')}`

let env: Tmp
let clock: number
let server: PhoneServer
let devices: DeviceRegistry
let saved: string | null

const ai = { run: async () => ({ ok: false }) } as never

function block(n: number, title: string, start: string, end: string, extra: Partial<Block> = {}): Block {
  return {
    id: ULID(n),
    type: 'block',
    created: '2026-11-01T08:00:00Z',
    updated: '2026-11-01T08:00:00Z',
    device: 'test-pc',
    title,
    start,
    end,
    kind: 'study',
    outdoor: false,
    source: 'manual',
    status: 'planned',
    ...extra,
  }
}

beforeEach(async () => {
  env = await tmpEnv()
  clock = NOW.getTime()
  saved = null
  devices = new DeviceRegistry({ read: async () => saved, write: async (t) => void (saved = t) }, () => clock)
  const api = new PhoneApi({
    store: env.store,
    dataRoot: join(env.dir, 'data'),
    now: () => new Date(clock),
    capture: createPhoneCapture({ store: env.store, dataRoot: join(env.dir, 'data'), device: 'test-pc', ai, now: () => new Date(clock) }),
  })
  server = new PhoneServer({ api, devices, port: 0, allowLoopback: true, now: () => clock })
  await server.listenOn('127.0.0.1')
})

afterEach(async () => {
  await server.stop()
  await env.cleanup()
})

function base(): string {
  const l = server.listening()[0]
  return `http://127.0.0.1:${l?.port}`
}

async function pairDevice(): Promise<string> {
  const { code } = devices.newPairingCode()
  const res = await fetch(`${base()}/v1/pair`, { method: 'POST', body: JSON.stringify({ code, name: 'Pixel' }) })
  return ((await res.json()) as { token: string }).token
}

const call = (path: string, token: string, body?: unknown): Promise<Response> =>
  fetch(`${base()}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

describe('binding', () => {
  it('classifies private, Tailscale, loopback and public addresses', () => {
    expect(classifyAddress('192.168.1.20')).toBe('lan')
    expect(classifyAddress('10.0.0.5')).toBe('lan')
    expect(classifyAddress('172.16.0.1')).toBe('lan')
    expect(classifyAddress('172.31.255.1')).toBe('lan')
    expect(classifyAddress('172.32.0.1')).toBe('rejected')
    expect(classifyAddress('100.64.0.1')).toBe('tailscale')
    expect(classifyAddress('100.127.255.255')).toBe('tailscale')
    expect(classifyAddress('100.128.0.1')).toBe('rejected')
    expect(classifyAddress('127.0.0.1')).toBe('loopback')
    for (const bad of ['0.0.0.0', '8.8.8.8', '::', '::1', 'localhost', '192.168.1', '192.168.1.256', '010.0.0.1', '']) {
      expect(classifyAddress(bad)).toBe('rejected')
    }
  })

  it('refuses 0.0.0.0 and public addresses, and loopback unless a test allows it', async () => {
    expect(() => assertBindable('0.0.0.0')).toThrow()
    expect(() => assertBindable('203.0.113.7')).toThrow()
    expect(() => assertBindable('127.0.0.1')).toThrow()
    expect(() => assertBindable('127.0.0.1', true)).not.toThrow()
    await expect(server.listenOn('0.0.0.0')).rejects.toThrow()
    await expect(server.listenOn('8.8.8.8')).rejects.toThrow()
    expect(server.listening().map((l) => l.address)).toEqual(['127.0.0.1'])
  })

  it('only picks private IPv4 interfaces of this PC', () => {
    const info = (address: string, family = 'IPv4', internal = false) => ({ address, family, internal, netmask: '', mac: '', cidr: null })
    const found = bindableAddresses({
      eth: [info('192.168.1.20'), info('fe80::1', 'IPv6'), info('203.0.113.9')],
      ts: [info('100.101.102.103')],
      lo: [info('127.0.0.1', 'IPv4', true)],
    } as never)
    expect(found).toEqual(['100.101.102.103', '192.168.1.20'])
  })

  it('answers only peers on private addresses', () => {
    expect(isAllowedPeer('::ffff:192.168.1.5')).toBe(true)
    expect(isAllowedPeer('8.8.8.8')).toBe(false)
    expect(isAllowedPeer(undefined)).toBe(false)
  })

  it('syncs the bound addresses with the network', async () => {
    let addresses = ['127.0.0.1']
    const s = new PhoneServer({
      api: new PhoneApi({ store: env.store, dataRoot: env.dir, now: () => NOW, capture: createPhoneCapture({ store: env.store, dataRoot: env.dir, device: 'x', ai }) }),
      devices,
      port: 0,
      allowLoopback: true,
      interfaces: () => ({ lo: addresses.map((address) => ({ address, family: 'IPv4', internal: true })) }) as never,
    })
    expect((await s.sync()).map((l) => l.address)).toEqual(['127.0.0.1'])
    addresses = []
    expect(await s.sync()).toEqual([])
    await s.stop()
  })
})

describe('pairing and tokens', () => {
  it('pairs once with a 6-digit code and stores only a hash', async () => {
    const { code, expiresAt } = devices.newPairingCode()
    expect(code).toMatch(/^\d{6}$/)
    expect(Date.parse(expiresAt) - clock).toBe(PAIRING_TTL_MS)
    const res = await fetch(`${base()}/v1/pair`, { method: 'POST', body: JSON.stringify({ code, name: 'Pixel 8' }) })
    expect(res.status).toBe(200)
    const { token } = (await res.json()) as { token: string }
    expect(token.length).toBeGreaterThan(30)
    expect(saved).toContain(hashToken(token))
    expect(saved).not.toContain(token)
    expect(devices.list()).toHaveLength(1)
    const again = await fetch(`${base()}/v1/pair`, { method: 'POST', body: JSON.stringify({ code }) })
    expect(again.status).toBe(401)
  })

  it('expires the code after 5 minutes', async () => {
    const { code } = devices.newPairingCode()
    clock += PAIRING_TTL_MS + 1
    expect(devices.pairing()).toBeNull()
    const res = await fetch(`${base()}/v1/pair`, { method: 'POST', body: JSON.stringify({ code }) })
    expect(res.status).toBe(401)
  })

  it('burns the code after too many wrong guesses', async () => {
    const { code } = devices.newPairingCode()
    for (let i = 0; i < MAX_WRONG_CODES; i++) expect(await devices.pair(code === '000000' ? '111111' : '000000', 'x')).toBeNull()
    expect(await devices.pair(code, 'x')).toBeNull()
  })

  it('needs a valid token on every endpoint and answers ping without one', async () => {
    expect((await fetch(`${base()}/v1/ping`)).status).toBe(200)
    expect((await fetch(`${base()}/v1/today`)).status).toBe(401)
    expect((await call('/v1/today', 'wrong')).status).toBe(401)
    const token = await pairDevice()
    expect((await call('/v1/today', token)).status).toBe(200)
  })

  it('revokes a device', async () => {
    const token = await pairDevice()
    const id = devices.list()[0]?.id ?? ''
    expect(await devices.revoke(id)).toBe(true)
    expect((await call('/v1/today', token)).status).toBe(401)
  })

  it('rate-limits failed attempts to 5 per minute and recovers', async () => {
    for (let i = 0; i < 5; i++) expect((await call('/v1/today', 'bad')).status).toBe(401)
    const blocked = await call('/v1/today', 'bad')
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    clock += 61_000
    expect((await call('/v1/today', 'bad')).status).toBe(401)
  })

  it('limiter unit: window slides', () => {
    let t = 0
    const l = new FailureLimiter(() => t)
    for (let i = 0; i < 5; i++) l.record('a')
    expect(l.retryAfter('a')).toBeGreaterThan(0)
    expect(l.retryAfter('b')).toBe(0)
    t = 60_001
    expect(l.retryAfter('a')).toBe(0)
  })

  it('survives a damaged device file', async () => {
    const d = new DeviceRegistry({ read: async () => '{not json', write: async () => undefined })
    await d.load()
    expect(d.list()).toEqual([])
  })
})

describe('requests', () => {
  it('rejects bad JSON, wrong methods, unknown paths and oversized bodies', async () => {
    const token = await pairDevice()
    const bad = await fetch(`${base()}/v1/thoughts`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{oops' })
    expect(bad.status).toBe(400)
    expect((await fetch(`${base()}/v1/today`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: '{}' })).status).toBe(405)
    expect((await call('/v1/nope', token)).status).toBe(404)
    const big = await fetch(`${base()}/v1/thoughts`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: 'x'.repeat(MAX_BODY_BYTES + 10) })
    expect(big.status).toBe(413)
  })

  it('validates payloads and names fields, not values', async () => {
    const token = await pairDevice()
    const res = await call('/v1/thoughts', token, { text: '' })
    expect(res.status).toBe(400)
    const json = (await res.json()) as { error: string; fields: string[] }
    expect(json.fields[0]).toContain('text')
    expect((await call('/v1/thoughts', token, { text: 'ok', extra: 1 })).status).toBe(400)
    expect((await call('/v1/capture', token, { line: 'a'.repeat(2001) })).status).toBe(400)
    expect((await call('/v1/workouts', token, { sport: 'swimming', title: 'x', start: 'now' })).status).toBe(400)
    expect((await call('/v1/usage', token, { date: '2026-13-40', entries: [] })).status).toBe(400)
    expect((await call('/v1/usage', token, { date: '2026-11-26', entries: [{ package: 'not a package', minutes: 5 }] })).status).toBe(400)
    expect((await call('/v1/changes?since=garbage', token)).status).toBe(400)
  })
})

describe('GET /v1/today', () => {
  it('returns today and tomorrow, the next block and the alarm suggestion', async () => {
    const token = await pairDevice()
    await env.store.write({ frontmatter: block(1, 'Lecture', '2026-11-26T09:00:00+01:00', '2026-11-26T10:00:00+01:00'), body: '' })
    await env.store.write({ frontmatter: block(2, 'Evening run', '2026-11-26T21:30:00+01:00', '2026-11-26T22:30:00+01:00'), body: '' })
    await env.store.write({ frontmatter: block(3, 'Algorithms', '2026-11-27T09:00:00+01:00', '2026-11-27T11:00:00+01:00'), body: '' })
    await env.store.write({ frontmatter: block(4, 'Gym', '2026-11-27T07:30:00+01:00', '2026-11-27T08:30:00+01:00'), body: '' })
    await env.store.write({ frontmatter: block(5, 'Cancelled', '2026-11-27T06:00:00+01:00', '2026-11-27T07:00:00+01:00', { status: 'cancelled' }), body: '' })
    await env.store.write({ frontmatter: block(6, 'Next week', '2026-12-03T09:00:00+01:00', '2026-12-03T10:00:00+01:00'), body: '' })
    const body = (await (await call('/v1/today', token)).json()) as {
      date: string
      blocks: { title: string; day: string }[]
      next: { title: string } | null
      alarm: { text: string; time: string; cutsSleep: boolean; firstBlockTitle: string } | null
    }
    expect(body.date).toBe('2026-11-26')
    expect(body.blocks.map((b) => b.title)).toEqual(['Lecture', 'Evening run', 'Gym', 'Algorithms'])
    expect(body.blocks.map((b) => b.day)).toEqual(['today', 'today', 'tomorrow', 'tomorrow'])
    expect(body.next?.title).toBe('Evening run')
    expect(body.alarm).toMatchObject({ text: '06:30', time: '2026-11-27T06:30:00+01:00', firstBlockTitle: 'Gym', cutsSleep: false })
  })

  it('has no alarm when tomorrow is empty, and flags a short night', () => {
    expect(alarmFor([], [], '2026-11-27', '2026-11-26')).toBeNull()
    const sleep: Constraint = {
      id: ULID(9), type: 'constraint', created: '', updated: '', device: 'x', label: 'Sleep', weekdays: [4], startTime: '23:00', endTime: '07:00', kind: 'sleep',
    }
    const early = alarmFor([block(1, 'Early', '2026-11-27T06:00:00+01:00', '2026-11-27T07:00:00+01:00')], [sleep], '2026-11-27', '2026-11-26')
    expect(early).toMatchObject({ text: '05:00', cutsSleep: true, sleepMinutes: 360 })
    const fine = alarmFor([block(1, 'Late', '2026-11-27T09:00:00+01:00', '2026-11-27T10:00:00+01:00')], [sleep], '2026-11-27', '2026-11-26')
    expect(fine?.cutsSleep).toBe(false)
  })
})

describe('GET /v1/changes', () => {
  it('lists changed phone-visible entities after the cursor and never private PC types', async () => {
    const token = await pairDevice()
    const old = await env.store.write({ frontmatter: block(1, 'Old', '2026-11-26T09:00:00+01:00', '2026-11-26T10:00:00+01:00'), body: '' })
    await new Promise((r) => setTimeout(r, 1100))
    const fresh = await env.store.write({ frontmatter: block(2, 'New', '2026-11-26T11:00:00+01:00', '2026-11-26T12:00:00+01:00'), body: '' })
    await env.store.write({
      frontmatter: { id: ULID(20), type: 'review', created: '2026-11-25T08:00:00Z', updated: '2026-11-25T09:00:00Z', device: 'x', kind: 'daily', rangeStart: '2026-11-25', rangeEnd: '2026-11-25', private: true },
      body: 'secret',
    })
    const all = (await (await call('/v1/changes', token)).json()) as { cursor: string; more: boolean; changes: { type: string; id: string }[] }
    expect(all.changes.map((c) => c.type)).toEqual(['block', 'block'])
    expect(JSON.stringify(all)).not.toContain('secret')
    const after = new Date(Date.parse(old.frontmatter.updated) + 1000).toISOString()
    const inclusive = (await (await call(`/v1/changes?since=${encodeURIComponent(old.frontmatter.updated)}`, token)).json()) as typeof all
    expect(inclusive.changes).toHaveLength(2)
    const since = (await (await call(`/v1/changes?since=${encodeURIComponent(after)}`, token)).json()) as typeof all
    expect(since.changes.map((c) => c.id)).toEqual([ULID(2)])
    expect(since.cursor).toBe(fresh.frontmatter.updated)
    const none = (await (await call(`/v1/changes?since=${encodeURIComponent(since.cursor)}`, token)).json()) as typeof all
    expect(none.changes.map((c) => c.id)).toEqual([ULID(2)]) // the cursor is inclusive; the phone upserts by id
    expect(none.cursor).toBe(since.cursor)
    const future = (await (await call(`/v1/changes?since=${encodeURIComponent('2999-01-01T00:00:00Z')}`, token)).json()) as typeof all
    expect(future.changes).toEqual([])
    expect(future.cursor).toBe('2999-01-01T00:00:00Z')
    const paged = (await (await call('/v1/changes?limit=1', token)).json()) as typeof all
    expect(paged.changes).toHaveLength(1)
    expect(paged.more).toBe(true)
  })
})

describe('POST endpoints', () => {
  it('capture runs a line through the command pipeline and asks to confirm uncertain ones', async () => {
    const token = await pairDevice()
    const thought = (await (await call('/v1/capture', token, { line: 'thought: call the dentist' })).json()) as { ok: boolean; message: string }
    expect(thought.ok).toBe(true)
    const days = await env.store.list('thought')
    expect(days[0]?.frontmatter.thoughts).toEqual(['call the dentist'])
    const commands = await env.store.list('command')
    expect(commands.some((c) => c.frontmatter.raw === 'thought: call the dentist')).toBe(true)

    const pc = (await (await call('/v1/capture', token, { line: 'todo carmine: fix chart' })).json()) as { ok: boolean; message: string }
    expect(pc.ok).toBe(false)
    expect(pc.message).toContain('PC')
    const unknown = (await (await call('/v1/capture', token, { line: 'qqq zzz maybe or not' })).json()) as { ok: boolean }
    expect(unknown.ok).toBe(false)
  })

  it('capture asks for confirmation when the bar would, then runs with confirm', async () => {
    const token = await pairDevice()
    const first = (await (await call('/v1/capture', token, { line: 'dentist tomorrow 9:00' })).json()) as { ok: boolean; needsConfirmation?: boolean; summary?: string }
    if (first.needsConfirmation) {
      expect(first.ok).toBe(false)
      expect(first.summary).toBeTruthy()
      expect(await env.store.list('block')).toHaveLength(0)
    }
    const done = (await (await call('/v1/capture', token, { line: 'dentist tomorrow 9:00', confirm: true })).json()) as { ok: boolean }
    expect(done.ok).toBe(true)
    expect((await env.store.list('block'))[0]?.frontmatter.title.toLowerCase()).toContain('dentist')
  })

  it('a retried capture with the same requestId does not run twice', async () => {
    const token = await pairDevice()
    const body = { text: 'one', requestId: 'req-1' }
    await call('/v1/thoughts', token, body)
    await call('/v1/thoughts', token, body)
    expect((await env.store.list('thought'))[0]?.frontmatter.thoughts).toEqual(['one'])
  })

  it('thoughts keep the three-per-day rule', async () => {
    const token = await pairDevice()
    for (const t of ['a', 'b', 'c']) expect(((await (await call('/v1/thoughts', token, { text: t })).json()) as { ok: boolean }).ok).toBe(true)
    const fourth = (await (await call('/v1/thoughts', token, { text: 'd' })).json()) as { ok: boolean }
    expect(fourth.ok).toBe(false)
  })

  it('workouts are stored as private workout entities, once per id', async () => {
    const token = await pairDevice()
    const payload = {
      id: ULID(30),
      sport: 'lifting',
      title: 'Push',
      start: '2026-11-26T17:00:00+01:00',
      durationMin: 55,
      sets: [{ exercise: 'Bench press', reps: 5, weightKg: 80 }],
    }
    const first = (await (await call('/v1/workouts', token, payload)).json()) as { ok: boolean; duplicate: boolean }
    expect(first).toMatchObject({ ok: true, duplicate: false })
    const second = (await (await call('/v1/workouts', token, payload)).json()) as { duplicate: boolean }
    expect(second.duplicate).toBe(true)
    const stored = await env.store.list('workout')
    expect(stored).toHaveLength(1)
    expect(stored[0]?.frontmatter).toMatchObject({ private: true, sport: 'lifting', title: 'Push' })
  })

  it('usage is written to tito/phone/<date>.jsonl and merged by package', async () => {
    const token = await pairDevice()
    const file = join(env.dir, 'data', 'tito', 'phone', '2026-11-26.jsonl')
    await mkdir(join(env.dir, 'data', 'tito'), { recursive: true })
    await call('/v1/usage', token, { date: '2026-11-26', device: 'Pixel', entries: [{ package: 'com.instagram.android', minutes: 12.34, label: 'Instagram' }, { package: 'org.mozilla.firefox', minutes: 30 }] })
    const res = await call('/v1/usage', token, { date: '2026-11-26', entries: [{ package: 'com.instagram.android', minutes: 20 }] })
    expect(((await res.json()) as { packages: number }).packages).toBe(2)
    const rows = (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { package: string; minutes: number })
    expect(rows).toEqual([
      expect.objectContaining({ package: 'com.instagram.android', minutes: 20 }),
      expect.objectContaining({ package: 'org.mozilla.firefox', minutes: 30 }),
    ])
  })
})

describe('registerPhoneSync', () => {
  it('is off by default, stays off, and exposes the four channels', async () => {
    const h = harness()
    const phone = await registerPhoneSync({ handle: h.handle, store: env.store, dataRoot: join(env.dir, 'data'), device: 'test-pc', ai, userDataDir: join(env.dir, 'user') })
    expect(h.channels().sort()).toEqual(['phone:new-code', 'phone:revoke', 'phone:set-enabled', 'phone:status'])
    expect(await h.call('phone:status')).toMatchObject({ enabled: false, urls: [], pairing: null, devices: [] })
    const noCode = (await h.call('phone:new-code')) as { pairing: unknown }
    expect(noCode.pairing).toBeNull()
    await expect(h.call('phone:set-enabled', { enabled: 'yes' })).rejects.toThrow()
    await phone.stop()
  })
})
