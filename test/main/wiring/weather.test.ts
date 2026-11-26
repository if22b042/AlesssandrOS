import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrateSettings } from '../../../src/main/wiring/settings'
import { forecastUrl, knownRainKeys, parseForecast, rainSuggestions, registerWeather } from '../../../src/main/wiring/weather'
import type { Block } from '../../../src/shared/types'
import { harness, tmpEnv, type Tmp } from './helpers'

const NOW = new Date('2026-11-26T08:00:00Z')
const ULID = '01JABCDEFGHJKMNPQRSTVWXYZ0'

const block = (over: Partial<Block> = {}): Block => ({
  id: ULID,
  type: 'block',
  created: '2026-11-01T00:00:00Z',
  updated: '2026-11-01T00:00:00Z',
  device: 'pc',
  title: 'Run',
  start: '2026-11-26T16:00:00+01:00',
  end: '2026-11-26T17:00:00+01:00',
  kind: 'training',
  outdoor: true,
  source: 'manual',
  status: 'planned',
  ...over,
})

/** hourly entries starting 2026-11-26T14:00Z (= 15:00 Vienna) */
const hourly = (probs: number[]) => ({
  hourly: probs.map((p, i) => ({ time: new Date(Date.parse('2026-11-26T14:00:00Z') + i * 3_600_000).toISOString(), temperature: 5, precipitationProbability: p, weatherCode: 61 })),
})

describe('rainSuggestions', () => {
  it('suggests at >= 60 % during an outdoor block, with the reason format', () => {
    const [s] = rainSuggestions([block()], hourly([10, 60, 20]), NOW, new Set(), 'pc')
    expect(s).toMatchObject({ kind: 'calendar-change', state: 'pending', reason: 'Rain likely (60 %) at 16:00' })
    expect(s?.payload).toMatchObject({ origin: 'weather', blockId: ULID, date: '2026-11-26' })
  })
  it('does not suggest below the threshold', () => {
    expect(rainSuggestions([block()], hourly([10, 59, 20]), NOW, new Set(), 'pc')).toEqual([])
  })
  it('ignores indoor, cancelled and far-future blocks, and rain outside the block hours', () => {
    const w = hourly([90, 10, 90])
    expect(rainSuggestions([block({ outdoor: false })], w, NOW, new Set(), 'pc')).toEqual([])
    expect(rainSuggestions([block({ status: 'cancelled' })], w, NOW, new Set(), 'pc')).toEqual([])
    expect(rainSuggestions([block({ start: '2026-11-28T16:00:00+01:00', end: '2026-11-28T17:00:00+01:00' })], hourly([90, 90, 90]), NOW, new Set(), 'pc')).toEqual([])
    expect(rainSuggestions([block()], w, NOW, new Set(), 'pc')).toEqual([])
  })
  it('dedupes by block id + date (known keys and within one run)', async () => {
    const known = new Set([`${ULID}\u00002026-11-26`])
    expect(rainSuggestions([block()], hourly([80, 80, 80]), NOW, known, 'pc')).toEqual([])
    expect(rainSuggestions([block(), block()], hourly([80, 80, 80]), NOW, new Set(), 'pc')).toHaveLength(1)
  })
})

describe('parseForecast', () => {
  it('converts local wall-clock times with the UTC offset', () => {
    const data = parseForecast(
      {
        utc_offset_seconds: 3600,
        current: { time: '2026-11-26T09:00', temperature_2m: 4.5, weathercode: 3 },
        hourly: { time: ['2026-11-26T09:00'], temperature_2m: [4], precipitation_probability: [70], weathercode: [61] },
        daily: { time: ['2026-11-26'], weathercode: [61], temperature_2m_max: [6], temperature_2m_min: [1], precipitation_probability_max: [80] },
      },
      'Vienna',
      48.21,
      16.37,
      NOW.toISOString(),
    )
    expect(data.hourly[0]).toMatchObject({ time: '2026-11-26T08:00:00.000Z', precipitationProbability: 70 })
    expect(data.daily[0]).toMatchObject({ date: '2026-11-26', tMax: 6 })
    expect(() => parseForecast({}, 'x', 0, 0, 'x')).toThrow()
  })
  it('url uses the given coordinates and Vienna time zone', () => {
    expect(forecastUrl(48.21, 16.37)).toContain('latitude=48.21&longitude=16.37')
    expect(forecastUrl(1, 2)).toContain('timezone=Europe%2FVienna')
  })
})

describe('registerWeather', () => {
  let env: Tmp
  beforeEach(async () => {
    env = await tmpEnv()
  })
  afterEach(() => env.cleanup())

  it('fetches, caches, creates one suggestion and never duplicates it', async () => {
    await env.store.write({ frontmatter: block(), body: '' })
    const body = {
      utc_offset_seconds: 3600,
      hourly: { time: ['2026-11-26T15:00', '2026-11-26T16:00'], temperature_2m: [5, 5], precipitation_probability: [0, 85], weathercode: [3, 61] },
      daily: { time: ['2026-11-26'], weathercode: [61], temperature_2m_max: [6], temperature_2m_min: [1], precipitation_probability_max: [85] },
    }
    let calls = 0
    const fetchFake = (async () => {
      calls++
      return { ok: true, status: 200, json: async () => body }
    }) as unknown as typeof fetch
    const h = harness()
    const settings = async () => migrateSettings(env.store)
    const { job } = registerWeather({ handle: h.handle, store: env.store, userDataDir: env.dir, settings, device: 'pc', fetch: fetchFake, now: () => NOW })
    expect(await h.call('weather:get')).toBeNull()
    expect(await h.call('weather:get', { refresh: true })).toMatchObject({ place: 'Vienna' })
    await h.call('weather:get', { refresh: true })
    expect(calls).toBe(2)
    const suggestions = await env.store.list('suggestion')
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]?.frontmatter.reason).toBe('Rain likely (85 %) at 16:00')
    expect((await knownRainKeys(env.store)).size).toBe(1)
    expect(job.state().lastError).toBeNull()
  })

  it('rejects bad payloads', async () => {
    const h = harness()
    registerWeather({ handle: h.handle, store: env.store, userDataDir: env.dir, settings: () => migrateSettings(env.store), device: 'pc' })
    await expect(h.call('weather:get', { refresh: 'yes' })).rejects.toThrow()
    await expect(h.call('weather:get', { other: 1 })).rejects.toThrow()
  })
})
