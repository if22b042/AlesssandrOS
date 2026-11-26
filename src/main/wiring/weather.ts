import { join } from 'node:path'
import { ulid } from 'ulid'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { concreteBlocks } from '../../shared/rituals'
import type { Block, Settings, Suggestion } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { createJob, type Job } from './scheduler'
import { VIENNA } from './settings'
import type { WeatherData } from './types'
import { parsePayload, readFileOrNull, viennaDay, viennaTime, writeFileAtomic, type Handle } from './util'

export const WEATHER_INTERVAL_MS = 2 * 60 * 60 * 1000
/** FR-MAT-02. */
export const RAIN_THRESHOLD = 60
const HOUR_MS = 3_600_000
const INACTIVE = new Set(['cancelled', 'skipped', 'missed', 'done', 'auto-done'])

const getSchema = z.strictObject({ refresh: z.boolean().optional() }).optional()

export function forecastUrl(lat: number, lon: number): string {
  return (
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,weathercode' +
    '&hourly=temperature_2m,precipitation_probability,weathercode' +
    '&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&forecast_days=3&timezone=Europe%2FVienna'
  )
}

const num = z.number().nullable()
const responseSchema = z.object({
  utc_offset_seconds: z.number(),
  current: z.object({ time: z.string(), temperature_2m: num, weathercode: num }).optional(),
  hourly: z.object({ time: z.array(z.string()), temperature_2m: z.array(num), precipitation_probability: z.array(num), weathercode: z.array(num) }),
  daily: z.object({
    time: z.array(z.string()),
    weathercode: z.array(num),
    temperature_2m_max: z.array(num),
    temperature_2m_min: z.array(num),
    precipitation_probability_max: z.array(num),
  }),
})

/** Open-Meteo returns local wall-clock strings plus the UTC offset; convert to instants. */
function toInstant(local: string, offsetSeconds: number): string {
  return new Date(Date.parse(`${local.length === 16 ? `${local}:00` : local}Z`) - offsetSeconds * 1000).toISOString()
}

/** Pure: Open-Meteo JSON to `WeatherData`. Throws when the shape is wrong. */
export function parseForecast(json: unknown, place: string, lat: number, lon: number, fetchedAt: string): WeatherData {
  const r = responseSchema.parse(json)
  const off = r.utc_offset_seconds
  const h = r.hourly
  const d = r.daily
  return {
    fetchedAt,
    place,
    lat,
    lon,
    current: r.current ? { time: toInstant(r.current.time, off), temperature: r.current.temperature_2m ?? 0, weatherCode: r.current.weathercode ?? 0 } : null,
    hourly: h.time.map((t, i) => ({
      time: toInstant(t, off),
      temperature: h.temperature_2m[i] ?? 0,
      precipitationProbability: h.precipitation_probability[i] ?? 0,
      weatherCode: h.weathercode[i] ?? 0,
    })),
    daily: d.time.map((date, i) => ({
      date,
      tMax: d.temperature_2m_max[i] ?? 0,
      tMin: d.temperature_2m_min[i] ?? 0,
      precipitationProbabilityMax: d.precipitation_probability_max[i] ?? 0,
      weatherCode: d.weathercode[i] ?? 0,
    })),
  }
}

export const rainKey = (blockId: string, date: string): string => `${blockId}\u0000${date}`

/** Suggestion keys already created (any state, so a dismissed one is not re-suggested). */
export async function knownRainKeys(store: DataStore): Promise<Set<string>> {
  const keys = new Set<string>()
  for (const f of await store.list('suggestion')) {
    const p = f.frontmatter.payload
    if (p['origin'] === 'weather' && typeof p['blockId'] === 'string' && typeof p['date'] === 'string') keys.add(rainKey(p['blockId'], p['date']))
  }
  return keys
}

/**
 * Pure: pending rain suggestions (FR-MAT-02, BR-01: never changes the calendar). An outdoor, still-active block in the
 * next 24 h whose hours reach >= 60 % rain probability gets one `calendar-change` suggestion per block and date.
 */
export function rainSuggestions(
  blocks: Block[],
  weather: Pick<WeatherData, 'hourly'>,
  now: Date,
  known: ReadonlySet<string>,
  device: string,
): Suggestion[] {
  const from = now.toISOString()
  const to = new Date(now.getTime() + 24 * HOUR_MS).toISOString()
  const stamp = now.toISOString()
  const out: Suggestion[] = []
  const seen = new Set(known)
  for (const block of concreteBlocks(blocks, from, to)) {
    if (!block.outdoor || INACTIVE.has(block.status)) continue
    const start = Date.parse(block.start)
    const end = Date.parse(block.end)
    if (end <= now.getTime() || start >= now.getTime() + 24 * HOUR_MS) continue
    let peak: { probability: number; at: number } | undefined
    for (const hour of weather.hourly) {
      const hs = Date.parse(hour.time)
      if (hs >= end || hs + HOUR_MS <= Math.max(start, now.getTime())) continue
      if (peak === undefined || hour.precipitationProbability > peak.probability) peak = { probability: hour.precipitationProbability, at: hs }
    }
    if (!peak || peak.probability < RAIN_THRESHOLD) continue
    const date = viennaDay(block.start)
    const key = rainKey(block.id, date)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: ulid(),
      type: 'suggestion',
      created: stamp,
      updated: stamp,
      device,
      kind: 'calendar-change',
      reason: `Rain likely (${Math.round(peak.probability)} %) at ${viennaTime(new Date(Math.max(peak.at, start)))}`,
      payload: {
        origin: 'weather',
        blockId: block.id,
        ...(block.seriesId ? { seriesId: block.seriesId } : {}),
        date,
        probability: peak.probability,
        action: 'move',
        title: block.title,
        start: block.start,
      },
      state: 'pending',
    })
  }
  return out
}

export interface WeatherDeps {
  handle: Handle
  store: DataStore
  /** `<userData>`: the last forecast is cached there. */
  userDataDir: string
  settings: () => Promise<Settings>
  device: string
  fetch?: typeof fetch
  now?: () => Date
}

export function registerWeather(deps: WeatherDeps): { job: Job<WeatherData> } {
  const { handle, store, now = () => new Date() } = deps
  const cachePath = join(deps.userDataDir, 'weather.json')
  let cached: WeatherData | null | undefined

  async function load(): Promise<WeatherData | null> {
    if (cached !== undefined) return cached
    const raw = await readFileOrNull(cachePath)
    try {
      cached = raw ? (JSON.parse(raw) as WeatherData) : null
    } catch {
      cached = null
    }
    return cached
  }

  const job = createJob<WeatherData>({
    intervalMs: WEATHER_INTERVAL_MS,
    now,
    task: async () => {
      const w = (await deps.settings()).weather ?? VIENNA
      const res = await (deps.fetch ?? fetch)(forecastUrl(w.lat, w.lon), { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`Weather service answered HTTP ${res.status}`)
      const data = parseForecast(await res.json(), w.place, w.lat, w.lon, now().toISOString())
      cached = data
      await writeFileAtomic(cachePath, JSON.stringify(data))
      const blocks = (await store.list('block')).map((f) => f.frontmatter)
      for (const s of rainSuggestions(blocks, data, now(), await knownRainKeys(store), deps.device)) await store.write({ frontmatter: s, body: '' })
      return { result: data }
    },
  })

  handle(CHANNELS.weather.get, async (payload) => {
    const req = parsePayload(CHANNELS.weather.get, getSchema, payload)
    if (req?.refresh) await job.runNow()
    return load()
  })
  return { job }
}
