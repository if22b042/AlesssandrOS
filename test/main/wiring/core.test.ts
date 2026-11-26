import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_CHANNELS, CHANNELS } from '../../../src/shared/ipc/channels'
import { registerCalendar } from '../../../src/main/wiring/calendar'
import { createJob } from '../../../src/main/wiring/scheduler'
import { registerSecrets, SECRET_NAMES } from '../../../src/main/wiring/secrets'
import { migrateSettings } from '../../../src/main/wiring/settings'
import { harness, tmpEnv, type Tmp } from './helpers'

describe('IPC contract', () => {
  it('has no secrets:get and no channel that reads a secret', () => {
    expect(Object.keys(CHANNELS.secrets).sort()).toEqual(['has', 'set'])
    expect(ALL_CHANNELS.some((c) => /secret.*get|get.*secret/i.test(c))).toBe(false)
  })
  it('every channel is unique and named <module>:<action>', () => {
    expect(new Set(ALL_CHANNELS).size).toBe(ALL_CHANNELS.length)
    for (const c of ALL_CHANNELS) expect(c).toMatch(/^[a-z]+:[a-z-]+$/)
  })
})

describe('secrets', () => {
  let env: Tmp
  beforeEach(async () => {
    env = await tmpEnv()
  })
  afterEach(() => env.cleanup())

  it('registers only set and has', () => {
    const h = harness()
    registerSecrets({ handle: h.handle, secrets: env.secrets })
    expect(h.channels().sort()).toEqual(['secrets:has', 'secrets:set'])
  })

  it.each(SECRET_NAMES.filter((n) => n !== 'moodle.password'))('stores allow-listed %s', async (name) => {
    const h = harness()
    registerSecrets({ handle: h.handle, secrets: env.secrets })
    await h.call('secrets:set', { name, value: 'pw' })
    expect(await h.call('secrets:has', { name })).toBe(true)
    expect(env.secrets.get(name)).toBe('pw')
  })

  it.each([
    ['unknown name', { name: 'moodle.token', value: 'x' }],
    ['arbitrary name', { name: 'evil', value: 'x' }],
    ['extra field', { name: 'sogo.password', value: 'x', read: true }],
    ['empty value', { name: 'sogo.password', value: '' }],
    ['no payload', undefined],
  ])('rejects set with %s', async (_n, payload) => {
    const h = harness()
    registerSecrets({ handle: h.handle, secrets: env.secrets })
    await expect(h.call('secrets:set', payload)).rejects.toThrow(/secrets:set: invalid request/)
    expect(env.secrets.has('moodle.token')).toBe(false)
  })

  it('validation errors never contain the value', async () => {
    const h = harness()
    registerSecrets({ handle: h.handle, secrets: env.secrets })
    await expect(h.call('secrets:set', { name: 'nope', value: 'SuperSecret123' })).rejects.not.toThrow(/SuperSecret123/)
  })

  it('moodle.password goes to the transient sink and is never stored', async () => {
    const h = harness()
    const sink = vi.fn(async () => undefined)
    registerSecrets({ handle: h.handle, secrets: env.secrets, transient: { 'moodle.password': sink } })
    await h.call('secrets:set', { name: 'moodle.password', value: 'pw' })
    expect(sink).toHaveBeenCalledWith('pw')
    expect(env.secrets.has('moodle.password')).toBe(false)
  })

  it('has accepts moodle.token but rejects other names', async () => {
    const h = harness()
    registerSecrets({ handle: h.handle, secrets: env.secrets })
    expect(await h.call('secrets:has', { name: 'moodle.token' })).toBe(false)
    await expect(h.call('secrets:has', { name: 'other' })).rejects.toThrow()
  })
})

describe('calendar:import-cis', () => {
  let env: Tmp
  beforeEach(async () => {
    env = await tmpEnv()
  })
  afterEach(() => env.cleanup())

  it('validates the payload', async () => {
    const h = harness()
    registerCalendar({ handle: h.handle, store: env.store })
    expect(h.channels()).toEqual(['calendar:import-cis'])
    await expect(h.call('calendar:import-cis', { text: '' })).rejects.toThrow(/invalid request/)
    await expect(h.call('calendar:import-cis', { text: 'x', extra: 1 })).rejects.toThrow(/unrecognized_keys/)
    await expect(h.call('calendar:import-cis', 'x')).rejects.toThrow()
  })

  it('imports an .ics and returns counts', async () => {
    const h = harness()
    registerCalendar({ handle: h.handle, store: env.store, now: () => new Date('2026-11-26T10:00:00Z') })
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:a@cis',
      'DTSTART:20261201T090000Z',
      'DTEND:20261201T100000Z',
      'SUMMARY:Algorithms',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    expect(await h.call('calendar:import-cis', { text: ics })).toMatchObject({ created: 1, conflicts: 0 })
  })
})

describe('scheduler', () => {
  afterEach(() => vi.useRealTimers())

  it('never overlaps runs; a second request joins the running one', async () => {
    let active = 0
    let max = 0
    let release: () => void = () => undefined
    const task = vi.fn(async () => {
      active++
      max = Math.max(max, active)
      await new Promise<void>((r) => (release = r))
      active--
      return { result: 1 }
    })
    const job = createJob({ intervalMs: 1000, task })
    const a = job.runNow()
    const b = job.runNow()
    expect(task).toHaveBeenCalledTimes(1)
    expect(job.state().syncing).toBe(true)
    release()
    await Promise.all([a, b])
    expect(max).toBe(1)
    expect(job.state()).toMatchObject({ syncing: false, last: 1, lastError: null })
  })

  it('interval ticks while a run is in flight do not start another', async () => {
    vi.useFakeTimers()
    let release: () => void = () => undefined
    const task = vi.fn(() => new Promise<{ result: number }>((r) => (release = () => r({ result: 1 }))))
    const job = createJob({ intervalMs: 1000, task })
    job.start()
    expect(task).toHaveBeenCalledTimes(1) // on start
    await vi.advanceTimersByTimeAsync(5000)
    expect(task).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(task).toHaveBeenCalledTimes(2)
    job.stop()
    release()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('records errors calmly and keeps running; skipped runs change nothing', async () => {
    const job = createJob<number>({
      intervalMs: 1000,
      task: vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ skipped: true }),
    })
    await job.runNow()
    expect(job.state().lastError).toBe('boom')
    const before = job.state().lastRun
    await job.runNow()
    expect(job.state().lastRun).toBe(before)
  })
})

describe('settings migration', () => {
  let env: Tmp
  beforeEach(async () => {
    env = await tmpEnv()
  })
  afterEach(() => env.cleanup())

  it('adds Vienna weather and empty mail rules once', async () => {
    const first = await migrateSettings(env.store)
    expect(first.weather).toEqual({ lat: 48.21, lon: 16.37, place: 'Vienna' })
    expect(first.mail).toEqual({ alwaysImportant: [], neverImportant: [] })
    const second = await migrateSettings(env.store)
    expect(second.updated).toBe(first.updated)
    expect((await env.store.list('settings')).length).toBe(1)
  })
})
