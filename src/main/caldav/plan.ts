import type { Block, EntityFile } from '../../shared/types'
import { applyCisImport, planCisImport, type CisBlock, type ImportPlan } from '../calendar/cisImport'
import type { IcsEvent } from '../calendar/ics'

/** A Block with the extra frontmatter keys used to track a SOGo import (mirrors CisBlock with `sogo*`). */
export type SogoBlock = Block & {
  sogoUid?: string
  sogoEdited?: boolean
  sogoTitle?: string
  sogoLocation?: string
  sogoStart?: string
  sogoEnd?: string
}
export type ExistingSogoBlock = SogoBlock | EntityFile<Block>

export interface SogoImportPlan {
  create: Block[]
  update: { id: string; patch: Partial<SogoBlock> }[]
  cancel: string[]
  conflicts: string[]
  skipped: number
}

const FIELDS = ['Uid', 'Edited', 'Title', 'Location', 'Start', 'End'] as const

function rename(source: Record<string, unknown>, from: 'cis' | 'sogo', to: 'cis' | 'sogo'): Record<string, unknown> {
  const out: Record<string, unknown> = { ...source }
  for (const f of FIELDS) {
    const a = `${from}${f}`
    if (a in out) {
      out[`${to}${f}`] = out[a]
      delete out[a]
    }
  }
  return out
}

const fm = (b: ExistingSogoBlock): Record<string, unknown> => ('frontmatter' in b ? b.frontmatter : b) as unknown as Record<string, unknown>

export interface PlanWindow {
  from: Date
  to: Date
}

/**
 * Same rules as the CIS planner (baseline `sogo*` fields, manual edits win, never delete, cancel only future events),
 * implemented by mapping onto it. Blocks outside the fetched time window are not considered missing.
 */
export function planSogoImport(
  events: readonly IcsEvent[],
  existing: readonly ExistingSogoBlock[],
  now: string | Date,
  window?: PlanWindow,
): SogoImportPlan {
  const inWindow = (b: Record<string, unknown>): boolean => {
    if (!window || typeof b.start !== 'string') return true
    const t = Date.parse(b.start)
    return t >= window.from.getTime() && t <= window.to.getTime()
  }
  const asCis = existing
    .map(fm)
    .filter((b) => b.source === 'sogo' && inWindow(b))
    .map((b) => rename(b, 'sogo', 'cis') as unknown as CisBlock)
  const plan: ImportPlan = planCisImport(events, asCis, now)
  return {
    create: plan.create.map((b) => {
      const mapped = rename(b as unknown as Record<string, unknown>, 'cis', 'sogo')
      return { ...mapped, source: 'sogo', kind: 'appointment' } as unknown as Block
    }),
    update: plan.update.map((u) => ({ id: u.id, patch: rename(u.patch as Record<string, unknown>, 'cis', 'sogo') as Partial<SogoBlock> })),
    cancel: plan.cancel,
    conflicts: plan.conflicts.map((c) => c.replace('CIS times changed', 'SOGo times changed')),
    skipped: plan.skipped,
  }
}

/** Applies through the same DataStore writer as CIS (patches are generic frontmatter merges). */
export const applySogoImport = (store: Parameters<typeof applyCisImport>[0], plan: SogoImportPlan): ReturnType<typeof applyCisImport> =>
  applyCisImport(store, plan as unknown as ImportPlan)
