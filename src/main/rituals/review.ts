/** Day review (FR-AL-02, FR-AL-11): planned vs done from blocks, workouts and Tito evidence, plus a local one-line reason. */
import {
  concreteBlocks,
  dayTotals,
  evidenceStatus,
  onPlanMinutes,
  timeSinks,
  type ActivitySegment,
  type EvidenceStatus,
} from '../../shared/rituals'
import { reviewSchema, type Block, type Workout } from '../../shared/types'
import { viennaDate } from './clock'
import { baseFields, stamp, type RitualsEnv } from './env'
import { parseReason, reasonParts } from './prompts'
import type { DayReview, ReviewBlock, ReviewStatus } from './types'

export type DayFacts = Omit<DayReview, 'reason'>

const MINUTE_MS = 60_000

function displayStatus(block: Block, evidence: EvidenceStatus, nowMs: number): ReviewStatus {
  if (evidence === 'done' || evidence === 'auto-done') return 'done'
  if (evidence === 'partly') return 'partly'
  if (evidence === 'skipped') return 'skipped'
  if (evidence === 'missed') return 'missed'
  return Date.parse(block.end) > nowMs ? 'later' : 'missed'
}

/** Pure: the review of one Vienna day from already loaded data. Cancelled blocks do not count. */
export function buildFacts(date: string, blocks: Block[], segments: ActivitySegment[], workouts: Workout[], nowMs: number): DayFacts {
  const day = concreteBlocks(blocks, date, date)
    .filter((b) => b.allDay !== true && b.status !== 'cancelled' && viennaDate(Date.parse(b.start)) === date && Date.parse(b.end) > Date.parse(b.start))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))

  const lookup: Record<string, { status: EvidenceStatus; onPlanMinutes: number }> = {}
  const rows: ReviewBlock[] = day.map((block) => {
    const evidence = evidenceStatus(block, segments, workouts)
    const onPlan = Math.round(onPlanMinutes(block, segments) * 10) / 10
    lookup[block.id] = { status: evidence, onPlanMinutes: onPlan }
    const row: ReviewBlock = {
      id: block.id,
      title: block.title,
      start: block.start,
      end: block.end,
      kind: block.kind,
      minutes: Math.round((Date.parse(block.end) - Date.parse(block.start)) / MINUTE_MS),
      status: displayStatus(block, evidence, nowMs),
      onPlanMinutes: onPlan,
    }
    if (block.goal !== undefined) row.goal = block.goal
    return row
  })

  const totals = dayTotals(day, lookup, date)
  const sinks = timeSinks(segments, day, date, 3).map((s) => ({
    label: s.site ? `${s.site} in ${s.process}` : s.process,
    minutes: Math.round(s.minutes),
  }))
  return {
    date,
    plannedMinutes: Math.round(totals.plannedMinutes),
    doneMinutes: Math.round(totals.doneMinutes),
    blocks: rows,
    sinks,
    hasActivity: segments.some((s) => !s.idle),
  }
}

/** Loads blocks, workouts and Tito of one date and builds the facts (no model call). */
export async function loadFacts(env: RitualsEnv, date: string): Promise<DayFacts> {
  const [blocks, workouts, segments] = await Promise.all([
    env.store.list('block').then((l) => l.map((f) => f.frontmatter)),
    env.store.list('workout').then((l) => l.map((f) => f.frontmatter)),
    env.readTito(date),
  ])
  return buildFacts(date, blocks, segments, workouts, env.now().getTime())
}

async function storedReview(env: RitualsEnv, date: string): Promise<{ review: DayReview | null; id: string | null }> {
  const files = await env.store.list('review', { where: { kind: 'daily' } })
  const file = files.find((f) => f.frontmatter.rangeStart === date)
  if (!file) return { review: null, id: null }
  try {
    const parsed = JSON.parse(file.body) as DayReview
    return { review: parsed && parsed.date === date && Array.isArray(parsed.blocks) ? parsed : null, id: file.frontmatter.id }
  } catch {
    return { review: null, id: file.frontmatter.id }
  }
}

/** The stored one-line reason of a day, if any (no model call). */
export async function storedReason(env: RitualsEnv, date: string): Promise<string | null> {
  return (await storedReview(env, date)).review?.reason ?? null
}

/**
 * `rituals:day-review`. A finished day is reused from its stored private `review` entity; today is always rebuilt.
 * The reason comes from the local model (`yesterday-reason`) and never leaves this machine.
 */
export async function dayReview(env: RitualsEnv, date: string, refresh = false): Promise<DayReview> {
  const today = viennaDate(env.now().getTime())
  const stored = await storedReview(env, date)
  if (!refresh && date < today && stored.review !== null && stored.review.reason !== null) return stored.review

  const facts = await loadFacts(env, date)
  let reason: string | null = null
  if (facts.blocks.length > 0) {
    const result = await env.ai.run({ task: 'yesterday-reason', input: reasonParts(facts) })
    if (result.ok) reason = parseReason(result.output)
  }
  const review: DayReview = { ...facts, reason }

  const at = stamp(env)
  const existing = stored.id ? await env.store.read('review', stored.id) : null
  const frontmatter = reviewSchema.parse(
    existing
      ? { ...existing.frontmatter, updated: at }
      : { ...baseFields(env), type: 'review', kind: 'daily', rangeStart: date, rangeEnd: date, private: true },
  )
  await env.store.write({ frontmatter, body: JSON.stringify(review, null, 2), ...(existing ? { path: existing.path } : {}) })
  return review
}

