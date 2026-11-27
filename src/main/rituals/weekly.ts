/** Weekly recap data (FR-AL-21, FR-AL-23): per goal planned vs done, what kept slipping, consistency, what is near. */
import { concreteBlocks, consistency, evidenceStatus, onPlanMinutes } from '../../shared/rituals'
import { addDays, viennaDate } from './clock'
import type { RitualsEnv } from './env'
import { loadWindow } from './missed'
import { loadState } from './state'
import type { WeeklyData, WeeklyGoalRow, WeeklySlip } from './types'

const MINUTE_MS = 60_000

export async function weeklyData(env: RitualsEnv, weekStart: string): Promise<WeeklyData> {
  const nowMs = env.now().getTime()
  const weekEnd = addDays(weekStart, 6)
  const window = await loadWindow(env, weekEnd, 7)
  const [goals, milestones, state] = await Promise.all([
    env.store.list('goal').then((l) => l.map((f) => f.frontmatter)),
    env.store.list('milestone').then((l) => l.map((f) => f.frontmatter)),
    loadState(env.stateFile),
  ])

  const rows = new Map<string, WeeklyGoalRow>()
  const missedByTitle = new Map<string, WeeklySlip>()
  let totalPlanned = 0
  let totalDone = 0

  for (const block of concreteBlocks(window.blocks, weekStart, weekEnd)) {
    const date = viennaDate(Date.parse(block.start))
    // Only blocks that already started count: the plan of a future day is not a miss.
    if (date < weekStart || date > weekEnd || block.allDay === true || block.status === 'cancelled' || Date.parse(block.start) > nowMs) continue
    const minutes = Math.max(0, (Date.parse(block.end) - Date.parse(block.start)) / MINUTE_MS)
    const segments = window.segments.get(date) ?? []
    const evidence = evidenceStatus(block, segments, window.workouts)
    const done = evidence === 'done' || evidence === 'auto-done' ? minutes : evidence === 'partly' ? Math.min(minutes, onPlanMinutes(block, segments)) : 0

    const goal = goals.find((g) => g.id === block.goal)
    const key = goal?.id ?? ''
    const row = rows.get(key) ?? { goalId: goal?.id ?? null, title: goal?.title ?? 'No goal', colour: goal?.colour ?? null, plannedMinutes: 0, doneMinutes: 0 }
    row.plannedMinutes += minutes
    row.doneMinutes += done
    rows.set(key, row)
    totalPlanned += minutes
    totalDone += done

    const over = Date.parse(block.end) <= nowMs
    if (over && (evidence === 'none' || evidence === 'missed')) {
      const slip = missedByTitle.get(block.title) ?? { title: block.title, missed: 0, ...(goal ? { goal: goal.title } : {}) }
      slip.missed++
      missedByTitle.set(block.title, slip)
    }
  }

  const round = (n: number): number => Math.round(n)
  const nearEnd = addDays(weekEnd, 14)
  return {
    weekStart,
    weekEnd,
    goals: [...rows.values()]
      .map((r) => ({ ...r, plannedMinutes: round(r.plannedMinutes), doneMinutes: round(r.doneMinutes) }))
      .sort((a, b) => b.plannedMinutes - a.plannedMinutes),
    totalPlannedMinutes: round(totalPlanned),
    totalDoneMinutes: round(totalDone),
    // What kept slipping: the same block title missed more than once.
    slipped: [...missedByTitle.values()].filter((s) => s.missed >= 2).sort((a, b) => b.missed - a.missed).slice(0, 5),
    consistency: consistency([...state.ritualDates, ...(weekEnd >= viennaDate(nowMs) ? [viennaDate(nowMs)] : [])], weekEnd, 7),
    milestones: milestones
      .filter((m) => m.date > weekEnd && m.date <= nearEnd)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((m) => ({ title: m.title, date: m.date, ...(m.goal ? { goal: goals.find((g) => g.id === m.goal)?.title ?? m.goal } : {}) })),
  }
}
