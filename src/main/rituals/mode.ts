/** Ritual mode (FR-AL-01, FR-AL-30, FR-AL-34): morning or catch-up, consistency, and a seeded celebration. */
import { celebrationDue, consistency, ritualMode } from '../../shared/rituals'
import { addDays, viennaDate, viennaMinutes } from './clock'
import type { RitualsEnv } from './env'
import { loadFacts } from './review'
import { loadState, updateState } from './state'
import type { RitualMark, RitualMode } from './types'

/** A day starts at 04:00 (SPEC A3). */
export const DAY_START_MINUTES = 4 * 60
export const CONSISTENCY_WINDOW = 14

export async function ritualModeFor(env: RitualsEnv): Promise<RitualMode> {
  const nowMs = env.now().getTime()
  const today = viennaDate(nowMs)
  const state = await loadState(env.stateFile)
  const past = state.ritualDates.filter((d) => d <= today)
  const last = past.length > 0 ? past[past.length - 1] : null
  const { mode, gapDays } = ritualMode(last, today)
  // Opening the screen counts as today's ritual, so the count never shows today as a miss.
  const kept = consistency([...past, today], today, CONSISTENCY_WINDOW)

  let celebrate = false
  let celebrateReason = ''
  if (mode === 'morning') {
    const yesterday = await loadFacts(env, addDays(today, -1))
    const completed = yesterday.plannedMinutes > 0 && yesterday.doneMinutes >= yesterday.plannedMinutes * 0.9
    const due = celebrationDue(
      { today, ...kept, achievements: completed ? 1 : 0, lastCelebrationDate: state.lastCelebration ?? null },
      today,
    )
    celebrate = due.celebrate
    celebrateReason = due.reason
  }

  return {
    mode,
    gapDays,
    consistency: kept,
    celebrate,
    celebrateReason,
    today,
    openToday: viennaMinutes(nowMs) >= DAY_START_MINUTES && state.shownDate !== today,
  }
}

/** `rituals:mark`: remembers that a screen was shown, a ritual was done, or a celebration was shown. */
export async function markRitual(env: RitualsEnv, event: RitualMark): Promise<void> {
  const today = viennaDate(env.now().getTime())
  await updateState(env.stateFile, (s) => {
    if (event === 'shown') return { ...s, shownDate: today }
    if (event === 'celebrated') return { ...s, lastCelebration: today }
    return { ...s, ritualDates: [...s.ritualDates, today] }
  })
}
