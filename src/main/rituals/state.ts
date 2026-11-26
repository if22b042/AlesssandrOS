import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '../wiring/util'

/** Small private JSON next to the data: which days had a ritual, when the morning was shown, last celebration. */
export interface RitualState {
  ritualDates: string[]
  shownDate?: string
  lastCelebration?: string
  /** Inputs of the last suggestion run, so an unchanged morning does not ask the model again. */
  lastSuggest?: { date: string; key: string }
}

const EMPTY: RitualState = { ritualDates: [] }
const MAX_DATES = 120

export async function loadState(file: string): Promise<RitualState> {
  try {
    const json = JSON.parse(await readFile(file, 'utf8')) as Partial<RitualState>
    const dates = Array.isArray(json.ritualDates) ? json.ritualDates.filter((d): d is string => typeof d === 'string') : []
    return { ...json, ritualDates: dates }
  } catch {
    return { ...EMPTY, ritualDates: [] }
  }
}

const tails = new Map<string, Promise<unknown>>()

/** Serialised read-modify-write; concurrent updates never lose each other. */
export function updateState(file: string, mutate: (s: RitualState) => RitualState): Promise<RitualState> {
  const run = (tails.get(file) ?? Promise.resolve()).then(async () => {
    const next = mutate(await loadState(file))
    next.ritualDates = [...new Set(next.ritualDates)].sort().slice(-MAX_DATES)
    await writeFileAtomic(file, JSON.stringify(next))
    return next
  })
  tails.set(file, run.catch(() => undefined))
  return run
}
