import * as fs from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { BackupInfo } from './HistoryService'

export const BACKUP_PREFIX = 'AlessandrOS-backup-'
export const BACKUP_NAME = /^AlessandrOS-backup-\d{8}-\d{6}$/
export const MANIFEST = 'backup.json'

export interface BackupManifest {
  id: string
  /** ISO 8601 with offset. */
  time: string
  device: string
  fileCount: number
  sizeBytes: number
  /** Commit id of HEAD in the copied repository. */
  head: string
}

export function backupId(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${BACKUP_PREFIX}${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function isManifest(v: unknown): v is BackupManifest {
  if (typeof v !== 'object' || v === null) return false
  const m = v as Record<string, unknown>
  return typeof m['id'] === 'string' && typeof m['time'] === 'string' && !Number.isNaN(Date.parse(m['time'])) && typeof m['sizeBytes'] === 'number'
}

export async function readManifest(dir: string): Promise<BackupManifest | null> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(join(dir, MANIFEST), 'utf8'))
    return isManifest(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Valid backups in one target: folders matching the naming pattern that hold a readable manifest. Anything else is ignored. */
export async function scanTarget(target: string): Promise<{ dir: string; manifest: BackupManifest }[]> {
  let names: string[]
  try {
    names = await fs.readdir(target)
  } catch {
    return []
  }
  const found: { dir: string; manifest: BackupManifest }[] = []
  for (const name of names.filter((n) => BACKUP_NAME.test(n))) {
    const dir = join(target, name)
    const manifest = await readManifest(dir)
    if (manifest && manifest.id === name) found.push({ dir, manifest })
  }
  return found
}

export function toInfo(m: BackupManifest): BackupInfo {
  return { id: m.id, time: m.time, sizeBytes: m.sizeBytes }
}

/** ISO week key (`2026-W48`) of the calendar date at the start of an ISO timestamp. */
function weekKey(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1)
  return `${date.getUTCFullYear()}-W${Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7)}`
}

/** Ids to keep: the newest backup of each of the last `daily` days plus of each of the last `weekly` ISO weeks. */
export function selectKept(items: { id: string; time: string }[], daily = 14, weekly = 8): Set<string> {
  const sorted = [...items].sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || (a.id < b.id ? 1 : -1))
  const keep = new Set<string>()
  const days = new Set<string>()
  const weeks = new Set<string>()
  for (const it of sorted) {
    const day = it.time.slice(0, 10)
    if (!days.has(day) && days.size < daily) {
      days.add(day)
      keep.add(it.id)
    }
    const week = weekKey(it.time)
    if (!weeks.has(week) && weeks.size < weekly) {
      weeks.add(week)
      keep.add(it.id)
    }
  }
  return keep
}

/** Deletes surplus backups in one target (valid, pattern-matching folders only). Returns the deleted ids. */
export async function rotateTarget(target: string): Promise<string[]> {
  const found = await scanTarget(target)
  const keep = selectKept(found.map((f) => f.manifest))
  const deleted: string[] = []
  for (const f of found) {
    if (keep.has(f.manifest.id)) continue
    await fs.rm(f.dir, { recursive: true, force: true })
    deleted.push(f.manifest.id)
  }
  return deleted
}

/** Relative file paths (forward slashes) under `dir`, skipping the given top-level names and temp files. */
export async function listFiles(dir: string, skipTop: readonly string[] = []): Promise<string[]> {
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    for (const e of await fs.readdir(rel ? join(dir, rel) : dir, { withFileTypes: true })) {
      if (!rel && skipTop.includes(e.name)) continue
      const next = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) await walk(next)
      else if (e.isFile() && !e.name.includes('.tmp-')) out.push(next)
    }
  }
  await walk('')
  return out
}

/** Copies `src` to `dest`, never copying `dest`'s own location when it lies inside `src`. */
export async function copyTree(src: string, dest: string): Promise<{ fileCount: number; sizeBytes: number }> {
  const skip = resolve(dest)
  await fs.cp(src, dest, { recursive: true, filter: (p) => resolve(p) !== skip && !resolve(p).startsWith(skip + sep) })
  let fileCount = 0
  let sizeBytes = 0
  for (const rel of await listFiles(dest, [])) {
    fileCount++
    sizeBytes += (await fs.stat(join(dest, rel))).size
  }
  return { fileCount, sizeBytes }
}
