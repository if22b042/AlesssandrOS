/** Training plan logic (FR-ORA-32): parse the model's weeks, validate the progression, repair, place into free slots. */
import type { Workout } from '../types'
import { addDays, formatIso, parseHm, instantAt, viennaDate, weekStartOf, isDate } from './clock'
import { asNumber, asString, extractJson, isObject } from './json'
import { takeFromSlots, type Slot } from './slots'

export const SESSION_TYPES = ['easy', 'long', 'tempo', 'intervals', 'recovery', 'strength'] as const
export type SessionType = (typeof SESSION_TYPES)[number]

export interface TrainingSession {
  /** Vienna date. */
  day: string
  type: SessionType
  distanceKm: number
  durationMin: number
  intensity?: string
  /** Preferred start, HH:MM. */
  time?: string
}

export interface TrainingWeek {
  weekStart: string
  sessions: TrainingSession[]
}

/** Weekly distance may grow by at most this much (FR-ORA-32). */
export const MAX_WEEKLY_INCREASE = 0.1
/** Below this weekly distance the 10 % rule is not applied (a first week of a beginner). */
export const FLOOR_KM = 8
/** The last week before the race must be at most this share of the peak week. */
export const TAPER_SHARE = 0.75

const isType = (v: unknown): v is SessionType => typeof v === 'string' && (SESSION_TYPES as readonly string[]).includes(v)

/** `{"weeks":[{"weekStart"?,"sessions":[{"day","type","distanceKm","durationMin","intensity"?,"time"?}]}]}`. */
export function parseTrainingWeeks(output: string | undefined, maxWeeks = 40): TrainingWeek[] {
  const json = extractJson(output)
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json['weeks']) ? json['weeks'] : []
  const weeks: TrainingWeek[] = []
  for (const item of list as unknown[]) {
    if (weeks.length >= maxWeeks) break
    if (!isObject(item) || !Array.isArray(item['sessions'])) continue
    const sessions: TrainingSession[] = []
    for (const s of item['sessions'] as unknown[]) {
      if (!isObject(s)) continue
      const type = asString(s['type'], 20)?.toLowerCase()
      const day = asString(s['day'], 10)
      if (!isType(type) || !isDate(day)) continue
      const distanceKm = asNumber(s['distanceKm']) ?? 0
      const durationMin = asNumber(s['durationMin'])
      if (durationMin === undefined || durationMin < 10 || durationMin > 300 || distanceKm < 0 || distanceKm > 100) continue
      const intensity = asString(s['intensity'], 60)
      const time = asString(s['time'], 5)
      sessions.push({
        day,
        type,
        distanceKm: Math.round(distanceKm * 10) / 10,
        durationMin: Math.round(durationMin),
        ...(intensity ? { intensity } : {}),
        ...(time && parseHm(time) !== null ? { time } : {}),
      })
    }
    if (sessions.length === 0) continue
    const declared = asString(item['weekStart'], 10)
    const first = sessions.map((s) => s.day).sort()[0] ?? ''
    weeks.push({ weekStart: isDate(declared) ? weekStartOf(declared) : weekStartOf(first), sessions })
  }
  return weeks.sort((a, b) => a.weekStart.localeCompare(b.weekStart))
}

export const weekDistance = (w: TrainingWeek): number => Math.round(w.sessions.reduce((sum, s) => sum + s.distanceKm, 0) * 10) / 10

/** Average running km per week over the 4 weeks before `asOf` (zero weeks count). */
export function baselineWeeklyKm(workouts: readonly Workout[], asOf: string): number {
  const since = addDays(asOf, -28)
  let km = 0
  for (const w of workouts) {
    if (w.sport !== 'running') continue
    const d = viennaDate(Date.parse(w.start))
    if (d < since || d >= asOf) continue
    km += w.splits.reduce((sum, s) => sum + s.distanceKm, 0)
  }
  return Math.round((km / 4) * 10) / 10
}

export interface ProgressionContext {
  /** Weekly km the athlete currently runs. */
  baselineKm: number
  /** Race day: nothing may be planned on or after it. */
  raceDate?: string
  /** Today: nothing may be planned before it. */
  today: string
}

const capFor = (previous: number): number => Math.max(previous * (1 + MAX_WEEKLY_INCREASE), FLOOR_KM)

/** Problems of a plan against the progression rules; empty = valid. */
export function validateProgression(weeks: readonly TrainingWeek[], ctx: ProgressionContext): string[] {
  const problems: string[] = []
  let previous = ctx.baselineKm
  let peak = 0
  weeks.forEach((w, i) => {
    const km = weekDistance(w)
    if (km > capFor(previous) + 1e-9) problems.push(`week ${i + 1} (${w.weekStart}) runs ${km} km, more than 10 % above ${Math.round(previous * 10) / 10} km`)
    const days = new Set(w.sessions.map((s) => s.day))
    if (days.size > 6) problems.push(`week ${i + 1} (${w.weekStart}) has no rest day`)
    for (const s of w.sessions) {
      if (s.day < ctx.today) problems.push(`${s.day} is in the past`)
      if (ctx.raceDate !== undefined && s.day >= ctx.raceDate) problems.push(`${s.day} is not before the race`)
    }
    previous = km
    peak = Math.max(peak, km)
  })
  if (weeks.length >= 4) {
    const last = weekDistance(weeks[weeks.length - 1]!)
    if (last > peak * TAPER_SHARE + 1e-9) problems.push(`the last week (${last} km) is not a taper: it should be at most ${Math.round(TAPER_SHARE * 100)} % of the peak week (${peak} km)`)
  }
  return problems
}

const scaleWeek = (w: TrainingWeek, factor: number): TrainingWeek => ({
  weekStart: w.weekStart,
  sessions: w.sessions.map((s) => ({ ...s, distanceKm: Math.round(s.distanceKm * factor * 10) / 10, durationMin: Math.max(10, Math.round(s.durationMin * factor)) })),
})

/** Brings a plan inside the rules: caps weekly growth, adds a taper, keeps a rest day, drops past or post-race sessions. */
export function repairProgression(weeks: readonly TrainingWeek[], ctx: ProgressionContext): { weeks: TrainingWeek[]; notes: string[] } {
  const notes: string[] = []
  let repaired: TrainingWeek[] = weeks.map((w) => ({
    weekStart: w.weekStart,
    sessions: w.sessions.filter((s) => s.day >= ctx.today && (ctx.raceDate === undefined || s.day < ctx.raceDate)),
  }))
  repaired = repaired.filter((w) => w.sessions.length > 0)
  repaired = repaired.map((w) => {
    const days = [...new Set(w.sessions.map((s) => s.day))]
    if (days.length <= 6) return w
    // Drop the shortest session of the busiest-shared day until a rest day is left.
    const sessions = [...w.sessions].sort((a, b) => b.durationMin - a.durationMin)
    while (new Set(sessions.map((s) => s.day)).size > 6) sessions.pop()
    notes.push(`Added a rest day in the week of ${w.weekStart}.`)
    return { ...w, sessions: sessions.sort((a, b) => a.day.localeCompare(b.day)) }
  })
  let previous = ctx.baselineKm
  repaired = repaired.map((w, i) => {
    const km = weekDistance(w)
    const cap = capFor(previous)
    let out = w
    if (km > cap && km > 0) {
      out = scaleWeek(w, (cap / km) * 0.98)
      notes.push(`Week ${i + 1} was scaled down to stay within 10 % growth.`)
    }
    previous = weekDistance(out)
    return out
  })
  if (repaired.length >= 4) {
    const lastIndex = repaired.length - 1
    const peak = Math.max(...repaired.slice(0, lastIndex).map(weekDistance))
    const last = repaired[lastIndex]!
    const km = weekDistance(last)
    if (km > peak * TAPER_SHARE && km > 0) {
      repaired[lastIndex] = scaleWeek(last, (peak * TAPER_SHARE * 0.95) / km)
      notes.push('The last week was reduced to a taper.')
    }
  }
  return { weeks: repaired, notes }
}

export interface PlacedSession {
  start: string
  end: string
  session: TrainingSession
}

/** Puts each session into a free slot on its day or the day before or after (never two sessions a day). */
export function placeSessions(weeks: readonly TrainingWeek[], slots: readonly Slot[], ctx: { today: string; raceDate?: string }): { placed: PlacedSession[]; dropped: TrainingSession[]; remaining: Slot[] } {
  let remaining = [...slots]
  const placed: PlacedSession[] = []
  const dropped: TrainingSession[] = []
  const takenDays = new Set<string>()
  const sessions = weeks.flatMap((w) => w.sessions).sort((a, b) => a.day.localeCompare(b.day))
  for (const s of sessions) {
    const need = s.durationMin * 60_000
    let done = false
    for (const day of [s.day, addDays(s.day, -1), addDays(s.day, 1)]) {
      if (day < ctx.today || (ctx.raceDate !== undefined && day >= ctx.raceDate) || takenDays.has(day)) continue
      const wanted = s.time !== undefined ? parseHm(s.time) : null
      const slot = remaining.find((r) => viennaDate(r.startMs) === day && r.minutes * 60_000 >= need && (wanted === null || instantAt(day, wanted) + need <= r.endMs))
        ?? remaining.find((r) => viennaDate(r.startMs) === day && r.minutes * 60_000 >= need)
      if (!slot) continue
      const preferred = wanted === null ? slot.startMs : Math.max(slot.startMs, instantAt(day, wanted))
      const start = preferred + need <= slot.endMs ? preferred : slot.startMs
      placed.push({ start: formatIso(start), end: formatIso(start + need), session: s })
      remaining = takeFromSlots(remaining, start, start + need, 15)
      takenDays.add(day)
      done = true
      break
    }
    if (!done) dropped.push(s)
  }
  return { placed, dropped, remaining }
}

const TYPE_LABEL: Record<SessionType, string> = {
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo run',
  intervals: 'Intervals',
  recovery: 'Recovery run',
  strength: 'Strength',
}

export function sessionTitle(s: TrainingSession): string {
  return s.distanceKm > 0 ? `${TYPE_LABEL[s.type]} ${s.distanceKm} km` : `${TYPE_LABEL[s.type]} ${s.durationMin} min`
}
