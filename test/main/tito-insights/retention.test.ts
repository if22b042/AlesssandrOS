import { describe, expect, it } from 'vitest'
import { totalMinutes } from '../../../src/main/tito-insights/aggregate'
import { cutoffDate, runRetention, type AggFile, type RetentionFs } from '../../../src/main/tito-insights/retention'

const ROOT = '/data'
const ctx = { mappings: { processes: {}, sites: {} } }

function line(start: string, end: string, process = 'code', title = 'a - alpha', idle = false): string {
  return JSON.stringify({ device: 'pc', process, title, start, end, idle })
}

/** In-memory disk keyed by forward-slash path; records the order of writes and removals. */
function memoryFs(files: Record<string, string>, opts: { corruptWrite?: boolean } = {}): RetentionFs & { files: Map<string, string>; log: string[] } {
  const map = new Map(Object.entries(files))
  const log: string[] = []
  const norm = (p: string): string => p.replace(/\\/g, '/')
  return {
    files: map,
    log,
    list: async (dir) => {
      const prefix = norm(dir).replace(/\/$/, '') + '/'
      const seen = new Map<string, boolean>()
      for (const key of map.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        const slash = rest.indexOf('/')
        seen.set(slash === -1 ? rest : rest.slice(0, slash), slash !== -1)
      }
      return [...seen].map(([name, isDir]) => ({ name, isDir }))
    },
    read: async (p) => map.get(norm(p)) ?? null,
    write: async (p, text) => {
      log.push(`write ${norm(p)}`)
      map.set(norm(p), opts.corruptWrite ? '{"version":1,"rows":[]}' : text)
    },
    remove: async (p) => {
      log.push(`remove ${norm(p)}`)
      map.delete(norm(p))
    },
  }
}

const today = '2026-06-01'

describe('cutoffDate', () => {
  it('is 90 days before today', () => expect(cutoffDate('2026-06-01', 90)).toBe('2026-03-03'))
})

describe('runRetention', () => {
  const old1 = [line('2026-02-10T09:00:00+01:00', '2026-02-10T09:40:00+01:00'), line('2026-02-10T09:40:00+01:00', '2026-02-10T10:10:00+01:00', 'chrome', 'x - YouTube')].join('\n') + '\n'
  const old2 = line('2026-02-11T14:00:00+01:00', '2026-02-11T14:20:00+01:00') + '\n'
  const recent = line('2026-05-20T09:00:00+02:00', '2026-05-20T09:30:00+02:00') + '\n'

  it('aggregates old raw files per month, keeps the sum, and keeps recent files', async () => {
    const fs = memoryFs({ '/data/tito/pc/2026-02-10.jsonl': old1, '/data/tito/pc/2026-02-11.jsonl': old2, '/data/tito/pc/2026-05-20.jsonl': recent })
    const result = await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    expect(result.removed.sort()).toEqual(['pc/2026-02-10.jsonl', 'pc/2026-02-11.jsonl'])
    expect(fs.files.has('/data/tito/pc/2026-02-10.jsonl')).toBe(false)
    expect(fs.files.has('/data/tito/pc/2026-05-20.jsonl')).toBe(true)
    const agg = JSON.parse(fs.files.get('/data/tito/pc/agg/2026-02.json') ?? '') as AggFile
    expect(agg).toMatchObject({ version: 1, device: 'pc', month: '2026-02' })
    expect(totalMinutes(agg.rows.filter((r) => r.day === '2026-02-10'))).toBeCloseTo(70, 6)
    expect(totalMinutes(agg.rows.filter((r) => r.day === '2026-02-11'))).toBeCloseTo(20, 6)
    expect(JSON.stringify(agg)).not.toContain('a - alpha')
  })

  it('writes the aggregate before it removes any raw file', async () => {
    const fs = memoryFs({ '/data/tito/pc/2026-02-10.jsonl': old1 })
    await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    expect(fs.log[0]).toBe('write /data/tito/pc/agg/2026-02.json')
    expect(fs.log[1]).toBe('remove /data/tito/pc/2026-02-10.jsonl')
  })

  it('keeps the raw file when the stored aggregate does not verify', async () => {
    const fs = memoryFs({ '/data/tito/pc/2026-02-10.jsonl': old1 }, { corruptWrite: true })
    const result = await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    expect(result.removed).toEqual([])
    expect(result.kept).toEqual([{ file: 'pc/2026-02-10.jsonl', reason: 'aggregate could not be verified' }])
    expect(fs.files.has('/data/tito/pc/2026-02-10.jsonl')).toBe(true)
    expect(fs.log.some((l) => l.startsWith('remove'))).toBe(false)
  })

  it('never deletes a file with lines it could not read', async () => {
    const fs = memoryFs({ '/data/tito/pc/2026-02-10.jsonl': old1 + 'not json\n' })
    const result = await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    expect(result.removed).toEqual([])
    expect(result.kept[0]?.reason).toMatch(/could not be read/)
    expect(fs.files.has('/data/tito/pc/agg/2026-02.json')).toBe(false)
  })

  it('is safe to run again: a day is replaced, not added twice', async () => {
    const fs = memoryFs({ '/data/tito/pc/2026-02-10.jsonl': old1 })
    await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    // crash after the aggregate but before the delete: the raw file comes back
    fs.files.set('/data/tito/pc/2026-02-10.jsonl', old1)
    await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    const agg = JSON.parse(fs.files.get('/data/tito/pc/agg/2026-02.json') ?? '') as AggFile
    expect(totalMinutes(agg.rows)).toBeCloseTo(70, 6)
  })

  it('leaves other devices and non-day files alone', async () => {
    const fs = memoryFs({ '/data/tito/pc/notes.txt': 'x', '/data/tito/laptop/2026-02-10.jsonl': old1.replace(/"pc"/g, '"laptop"') })
    const result = await runRetention({ dataRoot: ROOT, today, ctx, projects: [], fs })
    expect(result.removed).toEqual(['laptop/2026-02-10.jsonl'])
    expect(fs.files.get('/data/tito/pc/notes.txt')).toBe('x')
    expect(fs.files.has('/data/tito/laptop/agg/2026-02.json')).toBe(true)
  })
})
