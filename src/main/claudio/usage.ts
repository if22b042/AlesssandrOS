import { basename, extname, join } from 'node:path'
import type { ChatFs } from '../chats/types'
import { decodeFolderName, isWorktreePath, makeKnown, nodeChatFs, normalizePath, projectOf } from '../chats/util'

/** FR-CLA-02: token usage from the session files (read-only), per day (Vienna), project and session. */

export interface Tokens {
  input: number
  output: number
  cacheCreation: number
  cacheRead: number
  messages: number
}

export interface SplitTokens {
  foreground: Tokens
  /** Usage of sessions started by AlessandrOS itself (cwd inside an `aos-claude-*` sandbox). */
  background: Tokens
}

export interface SessionUsage {
  id: string
  file: string
  cwd: string
  project: string
  background: boolean
  totals: Tokens
  byDay: Record<string, Tokens>
}

export interface UsageResult {
  total: SplitTokens
  byDay: Record<string, SplitTokens>
  byProject: Record<string, SplitTokens>
  sessions: SessionUsage[]
}

export const SANDBOX_PREFIX = 'aos-claude-'
const CONCURRENCY = 8

export function emptyTokens(): Tokens {
  return { input: 0, output: 0, cacheCreation: 0, cacheRead: 0, messages: 0 }
}

function add(into: Tokens, from: Tokens): void {
  into.input += from.input
  into.output += from.output
  into.cacheCreation += from.cacheCreation
  into.cacheRead += from.cacheRead
  into.messages += from.messages
}

const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** `YYYY-MM-DD` in Europe/Vienna, or '' for an unparseable timestamp. */
export function viennaDay(ts: string): string {
  const ms = Date.parse(ts)
  return Number.isNaN(ms) ? '' : dayFmt.format(new Date(ms))
}

export function isBackgroundCwd(cwd: string, prefix = SANDBOX_PREFIX): boolean {
  return normalizePath(cwd)
    .split('\\')
    .some((seg) => seg.toLowerCase().startsWith(prefix))
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
}

interface Entry {
  day: string
  t: Tokens
}

interface Parsed {
  id: string
  file: string
  cwd: string
  hasCwd: boolean
  entries: Entry[]
}

async function parseFile(fs: ChatFs, file: string, folder: string): Promise<Parsed> {
  let cwd = ''
  let lastDay = ''
  // The same API message can be written on several lines (one per content block): keep the last copy per id.
  const byKey = new Map<string, Entry>()
  let anon = 0
  try {
    for await (let line of fs.lines(file)) {
      if (line.charCodeAt(0) === 0xfeff) line = line.slice(1)
      if (line.trim() === '') continue
      let o: Record<string, unknown>
      try {
        const v: unknown = JSON.parse(line)
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue
        o = v as Record<string, unknown>
      } catch {
        continue
      }
      if (!cwd && typeof o.cwd === 'string' && o.cwd) cwd = o.cwd
      const ts = typeof o.timestamp === 'string' ? viennaDay(o.timestamp) : ''
      if (ts) lastDay = ts
      const msg = o.message
      if (!msg || typeof msg !== 'object') continue
      const m = msg as Record<string, unknown>
      const u = m.usage
      if (!u || typeof u !== 'object') continue
      const uu = u as Record<string, unknown>
      const t: Tokens = {
        input: num(uu.input_tokens),
        output: num(uu.output_tokens),
        cacheCreation: num(uu.cache_creation_input_tokens),
        cacheRead: num(uu.cache_read_input_tokens),
        messages: 1,
      }
      const mid = typeof m.id === 'string' ? m.id : ''
      const rid = typeof o.requestId === 'string' ? o.requestId : ''
      const key = mid || rid ? `${mid}|${rid}` : `anon-${anon++}`
      byKey.set(key, { day: ts || lastDay || 'unknown', t })
    }
  } catch {
    // unreadable file: keep what was read so far
  }
  const hasCwd = cwd !== ''
  return {
    id: basename(file, extname(file)),
    file,
    cwd: normalizePath(hasCwd ? cwd : decodeFolderName(folder)),
    hasCwd,
    entries: [...byKey.values()],
  }
}

function split(map: Record<string, SplitTokens>, key: string): SplitTokens {
  return (map[key] ??= { foreground: emptyTokens(), background: emptyTokens() })
}

/** Scans `<root>/<folder>/<id>.jsonl`. Strictly read-only, files streamed line by line. */
export async function scanUsage(root: string, fs: ChatFs = nodeChatFs()): Promise<UsageResult> {
  const files: { file: string; folder: string }[] = []
  try {
    for (const dir of await fs.readdir(root)) {
      if (!dir.isDirectory()) continue
      try {
        for (const c of await fs.readdir(join(root, dir.name))) {
          if (c.isFile() && c.name.endsWith('.jsonl')) files.push({ file: join(root, dir.name, c.name), folder: dir.name })
        }
      } catch {
        continue
      }
    }
  } catch {
    // no sessions folder
  }
  files.sort((a, b) => a.file.localeCompare(b.file))

  const parsed: Parsed[] = new Array<Parsed>(files.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++
      if (i >= files.length) return
      const f = files[i] as { file: string; folder: string }
      parsed[i] = await parseFile(fs, f.file, f.folder)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker))

  const known = makeKnown(parsed.filter((p) => p.hasCwd && !isWorktreePath(p.cwd)).map((p) => p.cwd))
  const result: UsageResult = {
    total: { foreground: emptyTokens(), background: emptyTokens() },
    byDay: {},
    byProject: {},
    sessions: [],
  }
  for (const p of parsed) {
    const background = isBackgroundCwd(p.cwd)
    const project = projectOf(p.cwd, known)
    const totals = emptyTokens()
    const byDay: Record<string, Tokens> = {}
    const side = background ? 'background' : 'foreground'
    for (const e of p.entries) {
      add(totals, e.t)
      add((byDay[e.day] ??= emptyTokens()), e.t)
      add(result.total[side], e.t)
      add(split(result.byDay, e.day)[side], e.t)
      add(split(result.byProject, project)[side], e.t)
    }
    result.sessions.push({ id: p.id, file: p.file, cwd: p.cwd, project, background, totals, byDay })
  }
  return result
}
