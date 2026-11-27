import { concreteBlocks } from '../../shared/rituals'
import { addDays, freeSlots, viennaDate, type PlanKindKey, type PlanPrefs, type Slot } from '../../shared/plans'
import type { Block } from '../../shared/types'
import { loadWindow, statusIn } from '../rituals/missed'
import type { PlansEnv } from './env'
import { currentPrefs } from './prefs'

/** Free slots for a kind of plan between two Vienna dates, from now on, shaped by learned preferences. */
export async function slotsFor(env: PlansEnv, kind: PlanKindKey, from: string, to: string): Promise<{ slots: Slot[]; prefs: PlanPrefs }> {
  const [blocks, constraints, prefs] = await Promise.all([
    env.store.list('block').then((l) => l.map((f) => f.frontmatter)),
    env.store.list('constraint').then((l) => l.map((f) => f.frontmatter)),
    currentPrefs(env),
  ])
  const concrete = concreteBlocks(blocks, addDays(from, -1), addDays(to, 1))
  const slots = freeSlots({ from, to, blocks: concrete, constraints, prefs, kind, minMinutes: 30, bufferMin: 10, notBeforeMs: env.now().getTime() })
  return { slots, prefs }
}

/** Share of past blocks of a kind (last 14 days) that were done; null when there were none. */
export async function completionRate(env: PlansEnv, kind: Block['kind']): Promise<number | null> {
  const nowMs = env.now().getTime()
  const today = viennaDate(nowMs)
  const window = await loadWindow(env.rituals, today, 14)
  const statusOf = statusIn(window)
  let planned = 0
  let done = 0
  for (const b of concreteBlocks(window.blocks, addDays(today, -13), today)) {
    if (b.kind !== kind || b.allDay === true || b.status === 'cancelled' || Date.parse(b.end) > nowMs) continue
    planned++
    const s = statusOf(b)
    if (s === 'done' || s === 'auto-done') done++
  }
  return planned === 0 ? null : Math.round((done / planned) * 100) / 100
}

/** "Mon 2026-12-01: 07:00-09:30, 17:00-18:00" per day, for the prompt. */
export function describeSlots(slots: readonly Slot[]): string {
  const byDay = new Map<string, string[]>()
  const hm = (iso: string): string => iso.slice(11, 16)
  for (const s of slots) {
    const day = viennaDate(s.startMs)
    byDay.set(day, [...(byDay.get(day) ?? []), `${hm(s.start)}-${hm(s.end)}`])
  }
  return [...byDay].map(([day, list]) => `${day}: ${list.join(', ')}`).join('\n') || '(no free time)'
}
