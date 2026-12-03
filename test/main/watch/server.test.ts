import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpError } from '../../../src/main/sync/api'
import { WatchServer, isLoopback, keyMatches } from '../../../src/main/watch/server'

const KEY = 'synthetic-test-key-123'
let key: string | null
let posted: unknown[]
let server: WatchServer

beforeEach(async () => {
  key = KEY
  posted = []
  server = new WatchServer({
    port: 0,
    key: () => key,
    api: {
      today: async () => ({ gen: 1, blocks: [], next: null, dl: [] }),
      gym: async () => ({ gen: 1, parts: [] }),
      workout: async (body) => {
        if (typeof body !== 'object' || body === null) throw new HttpError(400, 'Invalid workout')
        posted.push(body)
        return { ok: true }
      },
    },
  })
  await server.start()
})

afterEach(async () => {
  await server.stop()
})

const url = (path: string): string => `http://127.0.0.1:${server.port()}${path}`

describe('watch server', () => {
  it('answers today and gym with the right key, with or without the /aos prefix', async () => {
    for (const path of ['/watch/today', '/aos/watch/today']) {
      const res = await fetch(url(`${path}?k=${KEY}`))
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('application/json')
      expect(await res.json()).toEqual({ gen: 1, blocks: [], next: null, dl: [] })
    }
    expect(await (await fetch(url(`/watch/gym?k=${KEY}`))).json()).toEqual({ gen: 1, parts: [] })
  })

  it('refuses a wrong, missing or differently long key, and every key while none is set', async () => {
    for (const q of ['', '?k=', '?k=wrong', `?k=${KEY}x`, `?k=${KEY.slice(0, -1)}`]) {
      expect((await fetch(url(`/watch/today${q}`))).status).toBe(403)
    }
    key = null
    expect((await fetch(url(`/watch/today?k=${KEY}`))).status).toBe(403)
  })

  it('404 for unknown paths, 405 for wrong methods', async () => {
    expect((await fetch(url(`/v1/today?k=${KEY}`))).status).toBe(404)
    expect((await fetch(url(`/watch/today?k=${KEY}`), { method: 'POST', body: '{}' })).status).toBe(405)
    expect((await fetch(url(`/watch/workout?k=${KEY}`))).status).toBe(405)
  })

  it('posts a workout, 400 on bad JSON, 403 on a wrong key', async () => {
    const body = JSON.stringify({ id: 'w-1' })
    const ok = await fetch(url(`/watch/workout?k=${KEY}`), { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ ok: true })
    expect((await fetch(url(`/watch/workout?k=${KEY}`), { method: 'POST', body: '{nope' })).status).toBe(400)
    expect((await fetch(url(`/watch/workout?k=${KEY}`), { method: 'POST', body: 'null' })).status).toBe(400)
    expect((await fetch(url('/watch/workout?k=bad'), { method: 'POST', body })).status).toBe(403)
    expect(posted).toEqual([{ id: 'w-1' }])
  })

  it('refuses bodies over 64 KB', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(70 * 1024) })
    expect((await fetch(url(`/watch/workout?k=${KEY}`), { method: 'POST', body: big })).status).toBe(413)
    expect((await fetch(url('/watch/workout?k=bad'), { method: 'POST', body: big })).status).toBe(403)
  })

  it('binds 127.0.0.1 only', () => {
    expect(server.address()).toBe('127.0.0.1')
  })
})

describe('isLoopback / keyMatches', () => {
  it('accepts only loopback peers', () => {
    for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) expect(isLoopback(a)).toBe(true)
    for (const a of [undefined, '', '192.168.1.5', '100.101.102.103', '::ffff:10.0.0.1', 'fe80::1', '0.0.0.0']) expect(isLoopback(a)).toBe(false)
  })

  it('compares keys without throwing on length differences', () => {
    expect(keyMatches('abc', 'abc')).toBe(true)
    expect(keyMatches('abd', 'abc')).toBe(false)
    expect(keyMatches('ab', 'abc')).toBe(false)
    expect(keyMatches('', 'abc')).toBe(false)
    expect(keyMatches('abc', null)).toBe(false)
    expect(keyMatches('', '')).toBe(false)
  })
})
