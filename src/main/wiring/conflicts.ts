import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import type { ConflictKeep, SyncConflict } from '../../shared/history/types'
import { normalizeRel } from '../history/paths'
import { parsePayload, type Handle } from './util'

/** FR-SYN-04: Syncthing keeps both sides of a clash as `name.sync-conflict-YYYYMMDD-HHMMSS-DEVICEID.ext`. */
const CONFLICT = /^(.+)\.sync-conflict-\d{8}-\d{6}(?:-[A-Z0-9]{7})?(\.[^./\\]+)?$/
const SKIP_DIRS = new Set(['.git', '_trash', '.stfolder', '.stversions', 'node_modules'])
const TEXT_FILE = /\.(md|txt|json|ya?ml|csv|ics|html?|css|js|ts)$/i
const MAX_TEXT_BYTES = 256 * 1024

/** `notes/a.sync-conflict-20261120-101500-ABCDEFG.md` -> `notes/a.md`; null when the name is not a conflict file. */
export function originalOf(conflictRel: string): string | null {
  const slash = conflictRel.lastIndexOf('/')
  const dir = slash >= 0 ? conflictRel.slice(0, slash + 1) : ''
  const m = CONFLICT.exec(conflictRel.slice(slash + 1))
  return m ? `${dir}${m[1]}${m[2] ?? ''}` : null
}

async function walk(root: string, rel: string, out: string[]): Promise<void> {
  let entries
  try {
    entries = await readdir(join(root, rel), { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const child = rel === '' ? e.name : `${rel}/${e.name}`
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) await walk(root, child, out)
    } else if (e.isFile() && originalOf(child) !== null) out.push(child)
  }
}

async function readSide(root: string, rel: string): Promise<{ text: string | null; modified: string | null }> {
  let info
  try {
    info = await stat(join(root, rel))
  } catch {
    return { text: null, modified: null }
  }
  const modified = info.mtime.toISOString()
  if (!TEXT_FILE.test(rel) || info.size > MAX_TEXT_BYTES) return { text: null, modified }
  return { text: await readFile(join(root, rel), 'utf8'), modified }
}

/** Every Syncthing conflict file in the data folder with both sides read (text only), oldest conflict path first. */
export async function findConflicts(root: string): Promise<SyncConflict[]> {
  const found: string[] = []
  await walk(root, '', found)
  const out: SyncConflict[] = []
  for (const conflictPath of found.sort()) {
    const originalPath = originalOf(conflictPath)!
    const [c, o] = await Promise.all([readSide(root, conflictPath), readSide(root, originalPath)])
    out.push({
      conflictPath,
      originalPath,
      originalExists: o.modified !== null,
      conflictText: c.text,
      originalText: o.text,
      conflictModified: c.modified ?? '',
      originalModified: o.modified,
    })
  }
  return out
}

/** Moves a file to `_trash/` (BR-11), never overwriting an existing trash file. */
async function toTrash(root: string, rel: string, stamp: number): Promise<void> {
  if (!existsSync(join(root, rel))) return
  const dot = rel.lastIndexOf('.')
  const hasExt = dot > rel.lastIndexOf('/')
  const stem = hasExt ? rel.slice(0, dot) : rel
  const ext = hasExt ? rel.slice(dot) : ''
  let target = `_trash/${rel}`
  for (let n = 0; existsSync(join(root, target)); n++) target = `_trash/${stem}-${stamp}${n ? `-${n}` : ''}${ext}`
  await mkdir(dirname(join(root, target)), { recursive: true })
  await rename(join(root, rel), join(root, target))
}

/**
 * Keeps one side of a conflict: the other side goes to `_trash/`; the kept file ends up under the original name.
 * History keeps every earlier version of the original either way.
 */
export async function resolveConflict(root: string, conflictPath: string, keep: ConflictKeep, now: () => Date = () => new Date()): Promise<void> {
  const rel = normalizeRel(conflictPath)
  const original = originalOf(rel)
  if (original === null) throw new Error(`"${rel}" is not a sync conflict file.`)
  if (!existsSync(join(root, rel))) throw new Error(`"${rel}" no longer exists.`)
  const stamp = now().getTime()
  if (keep === 'original') {
    await toTrash(root, rel, stamp)
    return
  }
  await toTrash(root, original, stamp)
  await rename(join(root, rel), join(root, original))
}

const resolveSchema = z.strictObject({ conflictPath: z.string().min(1).max(1000), keep: z.enum(['original', 'conflict']) })

export interface ConflictsDeps {
  handle: Handle
  dataRoot: string
  now?: () => Date
}

/** `conflicts:list` and `conflicts:resolve`. */
export function registerConflicts({ handle, dataRoot, now }: ConflictsDeps): void {
  handle(CHANNELS.conflicts.list, () => findConflicts(dataRoot))
  handle(CHANNELS.conflicts.resolve, async (payload) => {
    const { conflictPath, keep } = parsePayload(CHANNELS.conflicts.resolve, resolveSchema, payload)
    await resolveConflict(dataRoot, conflictPath, keep, now)
  })
}
