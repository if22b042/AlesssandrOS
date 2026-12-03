import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerWatch, type WatchHandle } from '../../../src/main/watch'
import type { WatchStatus } from '../../../src/main/watch/types'
import { watchWorkoutId } from '../../../src/main/watch/workout'
import { harness, tmpEnv, type Harness, type Tmp } from '../wiring/helpers'
import { block, lifting, set } from './fixtures'

const NOW = new Date('2026-12-03T12:59:50Z') // 13:59:50 Vienna

let env: Tmp
let h: Harness
let watch: WatchHandle
let clock: number
let pushes: { url: string; body: string }[]

async function settingsWith(watchSettings: unknown): Promise<void> {
  const current = (await env.store.list('settings'))[0]
  const base = current?.frontmatter ?? { type: 'settings', autostart: false, escapeHotkey: 'Control+Alt+Escape', timeZone: 'Europe/Vienna', localModel: 'none', titoExclude: [] }
  await env.store.write({ ...(current ?? { body: '' }), frontmatter: { ...base, watch: watchSettings } } as never)
}

beforeEach(async () => {
  env = await tmpEnv()
  h = harness()
  clock = NOW.getTime()
  pushes = []
  await settingsWith({ ntfyUrl: 'http://127.0.0.1:8090', ntfyTopic: 'focus', bodyParts: { 'Bench press': 'Chest' } })
  watch = await registerWatch({
    handle: h.handle,
    store: env.store,
    secrets: env.secrets,
    port: 0,
    now: () => new Date(clock),
    fetch: async (url, init) => {
      pushes.push({ url, body: String(init?.body) })
      return new Response('{}')
    },
    tickMs: 0,
  })
})

afterEach(async () => {
  await watch.stop()
  await env.cleanup()
})

describe('registerWatch', () => {
  it('starts without a key, refuses everyone, then serves after a new key is made', async () => {
    const status = (await h.call('watch:status')) as WatchStatus
    expect(status).toMatchObject({ hasKey: false, error: null })
    expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect((await fetch(`${status.url}/watch/today?k=`)).status).toBe(403)

    const { key, status: after } = (await h.call('watch:new-key')) as { key: string; status: WatchStatus }
    expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(after.hasKey).toBe(true)
    expect(env.secrets.get('watch.key')).toBe(key)
    expect(JSON.stringify(await h.call('watch:status'))).not.toContain(key)

    await env.store.write({ frontmatter: block(1, 'Study Algo', '2026-12-03T14:00+01:00', '2026-12-03T15:00+01:00', { kind: 'study' }), body: '' })
    const today = (await (await fetch(`${status.url}/watch/today?k=${key}`)).json()) as { blocks: { t: string }[] }
    expect(today.blocks.map((b) => b.t)).toEqual(['Study Algo'])

    const second = (await h.call('watch:new-key')) as { key: string }
    expect(second.key).not.toBe(key)
    expect((await fetch(`${status.url}/watch/today?k=${key}`)).status).toBe(403)
  })

  it('stores a posted workout once, maps it into gym, and answers 400 on a bad body', async () => {
    const { key, status } = (await h.call('watch:new-key')) as { key: string; status: WatchStatus }
    await env.store.write({ frontmatter: lifting(5, '2026-11-20T17:00+01:00', [set('Bench press', 40)]), body: '' })
    const body = JSON.stringify({ id: 'w-1796212800', start: 1796212800, end: 1796216400, sets: [{ n: 'Bench press', w: 42.5, r: 8, t: 1796213000 }] })
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${status.url}/watch/workout?k=${key}`, { method: 'POST', body })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
    }
    const workouts = await env.store.list('workout')
    expect(workouts).toHaveLength(2)
    expect((await env.store.read('workout', watchWorkoutId('w-1796212800', 1796212800)))?.frontmatter).toMatchObject({ sport: 'lifting', durationMin: 60, private: true })
    const gym = await (await fetch(`${status.url}/watch/gym?k=${key}`)).json()
    expect(gym).toMatchObject({ parts: [{ p: 'Chest', x: [{ n: 'Bench press', w: 42.5 }] }] })
    expect((await fetch(`${status.url}/watch/workout?k=${key}`, { method: 'POST', body: '{"id":"x"}' })).status).toBe(400)
  })

  it('sends focus pushes once at the start of a study block, and none when the URL is empty', async () => {
    await env.store.write({ frontmatter: block(1, 'Study Algo', '2026-12-03T14:00+01:00', '2026-12-03T15:30+01:00', { kind: 'study' }), body: '' })
    await watch.tick()
    expect(pushes).toEqual([])
    clock += 20_000
    await watch.tick()
    await watch.tick()
    expect(pushes).toEqual([{ url: 'http://127.0.0.1:8090/focus', body: 'Study Algo starts · until 15:30' }])

    await settingsWith({ ntfyUrl: '', ntfyTopic: 'focus', bodyParts: {} })
    clock = Date.parse('2026-12-03T15:30:05+01:00')
    await watch.tick()
    expect(pushes).toHaveLength(1)
  })
})
