/** Catch-up (FR-AL-30..33): acknowledge the gap, then either a lighter re-plan or a fresh start. Never an overdue list. */
import { catchUpSummary, concreteBlocks } from '../../shared/rituals'
import { reviewSchema } from '../../shared/types'
import { addDays, viennaDate } from './clock'
import { patchBlock } from './blocks'
import { baseFields, type RitualsEnv } from './env'
import { loadWindow, statusIn } from './missed'
import { suggest } from './suggest'
import { markRitual } from './mode'
import type { CatchUpResult } from './types'
import { loadState } from './state'

const LOOKBACK_DAYS = 7

/**
 * `rituals:catch-up`. Both choices archive every missed block as `missed` (nothing is carried over as overdue).
 * "lighter" additionally asks the local model to re-plan the blocks whose goal is still alive.
 * The optional one-line answer is stored privately and only ever reaches the local model.
 */
export async function catchUp(env: RitualsEnv, choice: 'lighter' | 'fresh', answer?: string): Promise<CatchUpResult> {
  const now = env.now()
  const today = viennaDate(now.getTime())
  const state = await loadState(env.stateFile)
  const last = state.ritualDates.filter((d) => d < today).at(-1)
  const from = last && last > addDays(today, -LOOKBACK_DAYS) ? last : addDays(today, -LOOKBACK_DAYS)

  const window = await loadWindow(env, today, LOOKBACK_DAYS + 1)
  const [goals, milestones] = await Promise.all([
    env.store.list('goal').then((l) => l.map((f) => f.frontmatter)),
    env.store.list('milestone').then((l) => l.map((f) => f.frontmatter)),
  ])
  // A goal is still alive when it has a milestone after today or a target date that has not passed.
  const alive = new Set<string>()
  for (const m of milestones) if (m.goal && m.date > today) alive.add(m.goal)
  for (const g of goals) if (g.targetDate === undefined || g.targetDate >= today) alive.add(g.id)
  const summary = catchUpSummary(window.blocks, statusIn(window), from, today, now.toISOString(), [...alive])

  const concrete = new Map(concreteBlocks(window.blocks, addDays(today, -LOOKBACK_DAYS), today).map((b) => [b.id, b]))
  const ids = [...summary.relevantIds, ...summary.otherIds]
  const relevant = summary.relevantIds.flatMap((id) => concrete.get(id) ?? [])

  let marked = 0
  for (const id of ids) if (await patchBlock(env, id, { status: 'missed' })) marked++

  const note = answer?.trim()
  if (note) {
    const frontmatter = reviewSchema.parse({ ...baseFields(env), type: 'review', kind: 'catchup', rangeStart: from, rangeEnd: today, private: true })
    await env.store.write({ frontmatter, body: note.slice(0, 500) })
  }
  await markRitual(env, 'ritual')

  let suggested = 0
  if (choice === 'lighter') {
    const result = await suggest(env, today, { extraMissed: relevant, ...(note ? { catchUpNote: note.slice(0, 500) } : {}), force: true })
    suggested = result.created
  }
  return { marked, suggested }
}
