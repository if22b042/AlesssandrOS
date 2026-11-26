import { evidenceStatus, missedBlocks, type ActivitySegment, type EvidenceStatus } from '../../shared/rituals'
import type { Block, Workout } from '../../shared/types'
import { addDays, viennaDate } from './clock'
import type { RitualsEnv } from './env'

export interface Window {
  blocks: Block[]
  workouts: Workout[]
  /** Tito segments by Vienna date. */
  segments: Map<string, ActivitySegment[]>
}

/** Blocks, workouts and Tito of the `days` days ending at `endDate` (inclusive). */
export async function loadWindow(env: RitualsEnv, endDate: string, days: number): Promise<Window> {
  const dates = Array.from({ length: days }, (_, i) => addDays(endDate, i - (days - 1)))
  const [blocks, workouts, perDay] = await Promise.all([
    env.store.list('block').then((l) => l.map((f) => f.frontmatter)),
    env.store.list('workout').then((l) => l.map((f) => f.frontmatter)),
    Promise.all(dates.map((d) => env.readTito(d))),
  ])
  return { blocks, workouts, segments: new Map(dates.map((d, i) => [d, perDay[i] ?? []])) }
}

/** Evidence of one concrete block against the loaded window. */
export function statusIn(w: Window): (block: Block) => EvidenceStatus {
  return (block) => evidenceStatus(block, w.segments.get(viennaDate(Date.parse(block.start))) ?? [], w.workouts)
}

/** Planned blocks of the last 7 days that ended without evidence (FR-ORA-12), oldest first. */
export async function currentMissed(env: RitualsEnv): Promise<{ missed: Block[]; window: Window }> {
  const now = env.now()
  const window = await loadWindow(env, viennaDate(now.getTime()), 8)
  return { missed: missedBlocks(window.blocks, now.toISOString(), statusIn(window)), window }
}
