/** FR-ORA-21 / FR-ORA-20: plan and apply a CIS re-import without losing manual edits. */
import { ulid } from 'ulid'
import type { Block, EntityFile } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { parseIcs, type IcsEvent, type IcsParseResult } from './ics'

/** A Block with the extra frontmatter keys used to track a CIS import. */
export type CisBlock = Block & {
  cisUid?: string
  cisEdited?: boolean
  /** Last values CIS sent; the baseline against which manual edits are detected. */
  cisTitle?: string
  cisLocation?: string
  cisStart?: string
  cisEnd?: string
}
/** Callers may pass either the frontmatter objects or whole entity files. */
export type ExistingCisBlock = CisBlock | EntityFile<Block>

export interface ImportPlan {
  create: Block[]
  update: { id: string; patch: Partial<CisBlock> }[]
  cancel: string[]
  conflicts: string[]
  skipped: number
}

export interface ImportCounts {
  created: number
  updated: number
  cancelled: number
  conflicts: number
  skipped: number
}

const DEFAULT_DEVICE = 'main-pc'
const UNTITLED = '(untitled lecture)'

function sameInstant(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return false
  const x = Date.parse(a)
  const y = Date.parse(b)
  return !Number.isNaN(x) && !Number.isNaN(y) && x === y
}

interface FieldState {
  userChanged: boolean
  cisChanged: boolean
}

/** A field is user-changed only when it differs from the baseline CIS last sent. */
function fieldState(
  current: string | undefined,
  baseline: string | undefined,
  cisValue: string,
  edited: boolean,
  instant: boolean,
): FieldState {
  if (baseline === undefined) return { userChanged: false, cisChanged: false }
  const differs = (a: string | undefined, b: string | undefined): boolean =>
    instant ? !sameInstant(a, b) : (a ?? '') !== (b ?? '')
  return {
    userChanged: edited && differs(current, baseline),
    cisChanged: differs(baseline, cisValue),
  }
}

function isFuture(start: string, now: string): boolean {
  const a = Date.parse(start)
  const b = Date.parse(now)
  return !Number.isNaN(a) && !Number.isNaN(b) && a > b
}

function skippedEvents(events: readonly IcsEvent[]): number {
  return (events as Partial<IcsParseResult>).skipped ?? 0
}

function frontmatterOf(block: ExistingCisBlock): CisBlock {
  return ('frontmatter' in block ? block.frontmatter : block) as CisBlock
}

function isoNow(now: string | Date): string {
  return typeof now === 'string' ? now : now.toISOString()
}

/** Original slot of an overridden occurrence, used when it moved since the last import. */
function originalSlotUid(event: IcsEvent): string | undefined {
  const hash = event.uid.indexOf('#')
  if (hash < 0 || !event.recurrenceId) return undefined
  return `${event.uid.slice(0, hash)}#${event.recurrenceId}`
}

function newBlock(event: IcsEvent, now: string, device: string): CisBlock {
  const title = event.summary || UNTITLED
  const block: CisBlock = {
    id: ulid(),
    type: 'block',
    title,
    start: event.start,
    end: event.end,
    kind: 'lecture',
    outdoor: false,
    source: 'cis',
    status: 'planned',
    cisUid: event.uid,
    cisTitle: title,
    cisLocation: event.location ?? '',
    cisStart: event.start,
    cisEnd: event.end,
    created: now,
    updated: now,
    device,
  }
  if (event.location !== undefined) block.location = event.location
  return block
}

/** Pure: describes what a re-import would do, without touching the store. */
export function planCisImport(
  events: readonly IcsEvent[],
  existingCisBlocks: readonly ExistingCisBlock[],
  now: string | Date,
): ImportPlan {
  const stamp = isoNow(now)
  const plan: ImportPlan = {
    create: [],
    update: [],
    cancel: [],
    conflicts: [],
    skipped: skippedEvents(events),
  }
  const byUid = new Map<string, CisBlock>()
  for (const file of existingCisBlocks) {
    const block = frontmatterOf(file)
    if (block.cisUid && !byUid.has(block.cisUid)) byUid.set(block.cisUid, block)
  }
  const present = new Set<string>()
  const seenUids = new Set<string>()

  for (const event of events) {
    if (!event.uid) continue
    // A file may repeat a UID; the first occurrence wins and the rest are reported as skipped.
    if (seenUids.has(event.uid)) {
      plan.skipped++
      continue
    }
    seenUids.add(event.uid)
    present.add(event.uid)
    const previousUid = originalSlotUid(event)
    if (previousUid) present.add(previousUid)
    const existing = byUid.get(event.uid) ?? (previousUid ? byUid.get(previousUid) : undefined)

    if (event.status?.toUpperCase() === 'CANCELLED') {
      if (existing && existing.status !== 'cancelled') plan.cancel.push(existing.id)
      continue
    }
    const cisTitle = event.summary || UNTITLED
    const cisLocation = event.location ?? ''
    if (!existing) {
      const first = existingCisBlocks.length > 0 ? frontmatterOf(existingCisBlocks[0] as ExistingCisBlock) : undefined
      plan.create.push(newBlock(event, stamp, first?.device ?? DEFAULT_DEVICE))
      continue
    }

    const edited = existing.cisEdited === true
    const title = fieldState(existing.title, existing.cisTitle, cisTitle, edited, false)
    const location = fieldState(existing.location, existing.cisLocation, cisLocation, edited, false)
    const start = fieldState(existing.start, existing.cisStart, event.start, edited, true)
    const end = fieldState(existing.end, existing.cisEnd, event.end, edited, true)

    const changes: Partial<CisBlock> = {}
    if (!title.userChanged && (existing.title ?? '') !== cisTitle) changes.title = cisTitle
    if (!location.userChanged && (existing.location ?? '') !== cisLocation) changes.location = cisLocation
    if (!start.userChanged && !sameInstant(existing.start, event.start)) changes.start = event.start
    if (!end.userChanged && !sameInstant(existing.end, event.end)) changes.end = event.end
    // A cancelled block whose lecture reappears is restored rather than left cancelled.
    if (existing.status === 'cancelled') changes.status = 'planned'

    if ((start.userChanged || end.userChanged) && (start.cisChanged || end.cisChanged)) {
      plan.conflicts.push(`Block ${existing.id}: CIS times changed; manual times kept`)
    }
    // Baseline-only updates keep the "last values CIS sent" fresh, so a manual-time conflict
    // is reported once rather than on every subsequent import.
    const baselineChanged =
      title.cisChanged || location.cisChanged || start.cisChanged || end.cisChanged
    if (Object.keys(changes).length > 0 || baselineChanged) {
      plan.update.push({
        id: existing.id,
        patch: {
          ...changes,
          cisTitle,
          cisLocation,
          cisStart: event.start,
          cisEnd: event.end,
        },
      })
    }
  }

  // UIDs absent from the new file: cancel only future blocks, never delete or touch the past.
  for (const [uid, block] of byUid) {
    if (!present.has(uid) && block.status !== 'cancelled' && isFuture(block.start, stamp)) plan.cancel.push(block.id)
  }
  return plan
}

/** Writes the plan through the DataStore; updates/cancels keep the existing id and body. */
export async function applyCisImport(store: DataStore, plan: ImportPlan): Promise<ImportCounts> {
  for (const block of plan.create) {
    await store.write({ frontmatter: block as never, body: '' } as never)
  }
  for (const { id, patch } of plan.update) {
    const file = await store.read('block', id)
    if (!file) continue
    await store.write({ ...file, frontmatter: { ...file.frontmatter, ...patch } } as never)
  }
  for (const id of plan.cancel) {
    const file = await store.read('block', id)
    if (!file) continue
    await store.write({ ...file, frontmatter: { ...file.frontmatter, status: 'cancelled' } } as never)
  }
  return {
    created: plan.create.length,
    updated: plan.update.length,
    cancelled: plan.cancel.length,
    conflicts: plan.conflicts.length,
    skipped: plan.skipped,
  }
}

/** End-to-end entry point for the future IPC wiring. */
export async function importCisFile(store: DataStore, icsText: string, now: string): Promise<ImportCounts> {
  const events = parseIcs(icsText)
  const existing = (await store.list('block', { where: { source: 'cis' } })).map(
    (file) => file.frontmatter as CisBlock,
  )
  return applyCisImport(store, planCisImport(events, existing, now))
}
