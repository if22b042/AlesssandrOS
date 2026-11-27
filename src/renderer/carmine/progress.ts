/** Data shaping for the progress screens. Pure: no DOM. */
import type { BestEffort, EffortTarget } from '../../shared/carmine'
import type { Goal } from '../../shared/types'
import { parseDuration } from './model'
import { parseRaceTarget } from '../../shared/plans/predict'

export const EFFORT_ROWS: readonly { distanceKm: EffortTarget; label: string }[] = [
  { distanceKm: 1, label: '1 km' },
  { distanceKm: 5, label: '5 km' },
  { distanceKm: 10, label: '10 km' },
  { distanceKm: 21.0975, label: 'Half marathon' },
]

/** Race distance named in a goal title ("Half marathon under 1:45", "5k in 25:00"), or null. */
export function goalDistanceKm(title: string): EffortTarget | null {
  const t = title.toLowerCase()
  if (/half/.test(t)) return 21.0975
  if (/\b10\s?(k|km)\b/.test(t)) return 10
  if (/\b5\s?(k|km)\b/.test(t)) return 5
  if (/\b1\s?(k|km)\b/.test(t)) return 1
  return null
}

export interface GoalTarget {
  title: string
  distanceKm: EffortTarget
  targetSec: number
  /** Best logged time for that distance, null if none yet. */
  bestSec: number | null
}

/** The athletic goal with a time target and a recognisable distance, compared with the best logged effort. */
export function goalTarget(
  goals: Goal[],
  efforts: Partial<Record<EffortTarget, BestEffort>>,
): GoalTarget | null {
  for (const goal of goals) {
    if (goal.goalType !== 'athletic' || goal.targetValue === undefined) continue
    // The race kind ('<km>|<h:mm:ss>') wins; a plain time string with the distance in the title still works.
    const race = parseRaceTarget(goal.targetValue)
    const value = goal.targetValue.value
    const targetSec = race?.targetSeconds ?? (typeof value === 'string' ? parseDuration(value) : null)
    const distanceKm = (race?.distanceKm as EffortTarget | undefined) ?? goalDistanceKm(goal.title)
    if (targetSec === null || distanceKm === null) continue
    return { title: goal.title, distanceKm, targetSec, bestSec: efforts[distanceKm]?.durationSec ?? null }
  }
  return null
}

/** Several sessions on one day collapse to the highest value, so a time axis has one point per day. */
export function maxPerDay<T extends { date: string }>(items: T[], value: (item: T) => number): T[] {
  const best = new Map<string, T>()
  for (const item of items) {
    const prev = best.get(item.date)
    if (!prev || value(item) > value(prev)) best.set(item.date, item)
  }
  return [...best.values()].sort((a, b) => a.date.localeCompare(b.date))
}
