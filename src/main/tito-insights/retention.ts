import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { viennaDay, writeFileAtomic } from '../wiring/util'
import { aggregateHourly, totalMinutes, type AggRow } from './aggregate'
import type { CategoryContext, ProjectRef } from './categories'
import { parseSamples } from './samples'

export const RETENTION_DAYS = 90
const DAY_MS = 86_400_000
const RAW_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/

export interface AggFile {
  version: 1
  device: string
  month: string
  rows: AggRow[]
}

/** Disk access, injectable for tests. Paths are absolute. */
export interface RetentionFs {
  list(dir: string): Promise<{ name: string; isDir: boolean }[]>
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<void>
  remove(path: string): Promise<void>
}

export const nodeRetentionFs: RetentionFs = {
  list: async (dir) => {
    try {
      return (await readdir(dir, { withFileTypes: true })).map((e) => ({ name: e.name, isDir: e.isDirectory() }))
    } catch {
      return []
    }
  },
  read: async (path) => {
    try {
      return await readFile(path, 'utf8')
    } catch {
      return null
    }
  },
  write: writeFileAtomic,
  remove: (path) => rm(path, { force: true }),
}

export interface RetentionResult {
  /** Raw day files removed after their aggregate was written and verified. */
  removed: string[]
  /** Day files kept, with a calm reason (never content). */
  kept: { file: string; reason: string }[]
}

/** Vienna date `days` before `today`. */
export function cutoffDate(today: string, days: number): string {
  return viennaDay(new Date(Date.parse(`${today}T12:00:00Z`) - days * DAY_MS))
}

function parseAgg(text: string | null): AggFile | null {
  if (text === null) return null
  try {
    const data = JSON.parse(text) as Partial<AggFile>
    return data && data.version === 1 && Array.isArray(data.rows) ? (data as AggFile) : null
  } catch {
    return null
  }
}

/**
 * FR-TIT-11: raw day files older than 90 days become `tito/<device>/agg/<YYYY-MM>.json` (per hour per process/category).
 * A raw file is deleted only after the aggregate was written, read back, and its minutes for that day match the raw
 * samples; a file with unreadable lines is never deleted. Re-running is safe: a day's rows are replaced, not added.
 */
export async function runRetention(opts: {
  dataRoot: string
  today: string
  ctx: CategoryContext
  projects: readonly ProjectRef[]
  fs?: RetentionFs
  keepDays?: number
}): Promise<RetentionResult> {
  const fs = opts.fs ?? nodeRetentionFs
  const cutoff = cutoffDate(opts.today, opts.keepDays ?? RETENTION_DAYS)
  const titoDir = join(opts.dataRoot, 'tito')
  const result: RetentionResult = { removed: [], kept: [] }

  for (const dev of await fs.list(titoDir)) {
    if (!dev.isDir || dev.name.includes('..') || /[\\/]/.test(dev.name)) continue
    const deviceDir = join(titoDir, dev.name)
    const old = (await fs.list(deviceDir))
      .map((e) => ({ e, date: RAW_FILE.exec(e.name)?.[1] }))
      .filter((x): x is { e: { name: string; isDir: boolean }; date: string } => !x.e.isDir && x.date !== undefined && x.date < cutoff)
    const months = new Map<string, string[]>()
    for (const { date } of old) months.set(date.slice(0, 7), [...(months.get(date.slice(0, 7)) ?? []), date])

    for (const [month, dates] of months) {
      const aggPath = join(deviceDir, 'agg', `${month}.json`)
      const existing = parseAgg(await fs.read(aggPath))
      const raws = new Map<string, { file: string; rows: AggRow[]; minutes: number }>()
      for (const date of [...dates].sort()) {
        const file = join(deviceDir, `${date}.jsonl`)
        const text = await fs.read(file)
        if (text === null) continue
        const { samples, bad } = parseSamples(text)
        if (bad > 0) {
          result.kept.push({ file: `${dev.name}/${date}.jsonl`, reason: 'has lines that could not be read' })
          continue
        }
        const rows = aggregateHourly(samples, opts.ctx, opts.projects).filter((r) => r.day === date)
        // Samples are split per Vienna day by the recorder; rows of another day (a stray sample) keep the file instead.
        const total = samples.reduce((s, x) => s + (Date.parse(x.end) - Date.parse(x.start)) / 60_000, 0)
        if (Math.abs(totalMinutes(aggregateHourly(samples, opts.ctx, opts.projects)) - total) > 1e-6 || Math.abs(totalMinutes(rows) - total) > 1e-6) {
          result.kept.push({ file: `${dev.name}/${date}.jsonl`, reason: 'samples reach into another day' })
          continue
        }
        raws.set(date, { file, rows, minutes: total })
      }
      if (raws.size === 0) continue

      const replaced = new Set(raws.keys())
      const merged: AggFile = {
        version: 1,
        device: dev.name,
        month,
        rows: [...(existing?.rows.filter((r) => !replaced.has(r.day)) ?? []), ...[...raws.values()].flatMap((r) => r.rows)].sort(
          (a, b) => a.day.localeCompare(b.day) || a.hour - b.hour || a.process.localeCompare(b.process),
        ),
      }
      await fs.write(aggPath, JSON.stringify(merged) + '\n')

      // Verify by reading the file back.
      const back = parseAgg(await fs.read(aggPath))
      for (const [date, raw] of raws) {
        const stored = back ? totalMinutes(back.rows.filter((r) => r.day === date)) : NaN
        if (!(Math.abs(stored - raw.minutes) <= 1e-6)) {
          result.kept.push({ file: `${dev.name}/${date}.jsonl`, reason: 'aggregate could not be verified' })
          continue
        }
        await fs.remove(raw.file)
        result.removed.push(`${dev.name}/${date}.jsonl`)
      }
    }
  }
  return result
}
