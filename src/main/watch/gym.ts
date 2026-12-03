/** Owner: P9 (CAR). `GET /watch/gym` document: exercises per body part with the last logged weight. Pure. */
import { WATCH_BODY_PARTS as BODY_PARTS, type WatchBodyPart as BodyPart, type Workout } from '../../shared/types'
import { shorten } from './today'

export const MAX_PER_PART = 6

export interface WatchGym {
  gen: number
  parts: { p: BodyPart; x: { n: string; w: number }[] }[]
}

const norm = (name: string): string => name.trim().toLowerCase()

interface Stat {
  name: string
  sets: number
  weight: number
}

/** Every exercise ever logged (work sets) or listed in the body-part map, keyed case-insensitively. */
function stats(workouts: Workout[], bodyParts: Record<string, string>): Map<string, Stat> {
  const out = new Map<string, Stat>()
  const lifting = workouts.filter((w) => w.sport === 'lifting').sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  for (const w of lifting) {
    for (const s of w.sets) {
      if (s.warmup === true || s.exercise.trim() === '') continue
      const key = norm(s.exercise)
      const stat = out.get(key) ?? { name: s.exercise.trim(), sets: 0, weight: 0 }
      stat.sets += 1
      stat.weight = s.weightKg
      out.set(key, stat)
    }
  }
  for (const name of Object.keys(bodyParts)) {
    const key = norm(name)
    if (key !== '' && !out.has(key)) out.set(key, { name: name.trim(), sets: 0, weight: 0 })
  }
  return out
}

/** Names the watch may show, full spelling (used to map a cut name back on upload). */
export function knownExercises(workouts: Workout[], bodyParts: Record<string, string>): string[] {
  return [...stats(workouts, bodyParts).values()].map((s) => s.name)
}

export function partOf(exercise: string, bodyParts: Record<string, string>): BodyPart {
  const key = norm(exercise)
  const found = Object.entries(bodyParts).find(([name]) => norm(name) === key)?.[1]
  return (BODY_PARTS as readonly string[]).includes(found ?? '') ? (found as BodyPart) : 'Other'
}

export function buildGym(workouts: Workout[], bodyParts: Record<string, string>, now: Date): WatchGym {
  const byPart = new Map<BodyPart, Stat[]>()
  for (const stat of stats(workouts, bodyParts).values()) {
    const part = partOf(stat.name, bodyParts)
    byPart.set(part, [...(byPart.get(part) ?? []), stat])
  }
  const parts = BODY_PARTS.flatMap((p) => {
    const list = (byPart.get(p) ?? []).sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name)).slice(0, MAX_PER_PART)
    return list.length === 0 ? [] : [{ p, x: list.map((s) => ({ n: shorten(s.name, 16), w: s.weight })) }]
  })
  return { gen: Math.floor(now.getTime() / 1000), parts }
}
