import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { ChatDirent, ChatFs, ChatSession, ProjectGroup } from './types'

/** Real filesystem, read-only: streams lines (UTF-8 decoded by the stream, safe across chunk boundaries). */
export function nodeChatFs(): ChatFs {
  return {
    async readdir(path: string): Promise<ChatDirent[]> {
      return readdir(path, { withFileTypes: true })
    },
    async *lines(path: string): AsyncGenerator<string> {
      const stream = createReadStream(path, { encoding: 'utf8' })
      const rl = createInterface({ input: stream, crlfDelay: Infinity })
      try {
        for await (const line of rl) yield line
      } finally {
        rl.close()
        stream.destroy()
      }
    },
  }
}

/** Backslashes, no duplicate or trailing separators (drive root keeps its one). */
export function normalizePath(p: string): string {
  if (typeof p !== 'string') return ''
  let out = p.replace(/\//g, '\\')
  const unc = out.startsWith('\\\\')
  out = out.replace(/\\{2,}/g, '\\')
  if (unc) out = '\\' + out
  if (out.length > 1 && out.endsWith('\\') && !/^[A-Za-z]:\\$/.test(out)) out = out.slice(0, -1)
  return out
}

/** Case-insensitive comparison key (Windows). */
export function pathKey(p: string): string {
  return normalizePath(p).toLowerCase()
}

/**
 * FALLBACK HEURISTIC, used only when no line of a session carries `cwd`.
 * The folder encoding is lossy (`:`, `\`, `/`, space and `.` all become `-`), so the result is a guess:
 * `A--Documents-CV-Project` -> `A:\Documents\CV Project`. A known container (Documents, Users, ...) becomes
 * a path segment and the rest is read as one name with spaces; otherwise every `-` is a separator.
 */
export function decodeFolderName(encoded: string): string {
  if (typeof encoded !== 'string' || encoded === '') return ''
  const m = /^([A-Za-z])--(.*)$/.exec(encoded)
  if (!m) return encoded.replace(/-/g, ' ')
  const drive = m[1] as string
  const rest = m[2] as string
  const idx = rest.indexOf('-')
  if (idx <= 0) return `${drive}:\\${rest}`
  const head = rest.slice(0, idx)
  const tail = rest.slice(idx + 1)
  if (/^(documents|users|projects|code|repo|repos|src|work|workspace)$/i.test(head)) {
    return `${drive}:\\${head}\\${tail.replace(/-/g, ' ')}`
  }
  return `${drive}:\\${rest.replace(/-/g, '\\')}`
}

// The two documented worktree layouts (on normalised paths). No `$` anchor: subfolders inside a worktree fold too.
const DOT_CLAUDE_WT = /^(.*?)\\\.claude\\worktrees\\[^\\]+(?:\\.*)?$/i
const CLAUDE_WT = /^(.*?)\\Claude\\worktrees\\([^\\]+)\\[^\\]+(?:\\.*)?$/i

export function isWorktreePath(cwd: string): boolean {
  if (typeof cwd !== 'string') return false
  const p = normalizePath(cwd)
  return DOT_CLAUDE_WT.test(p) || CLAUDE_WT.test(p)
}

/** Known (non-worktree) project paths, indexed by case-insensitive key and by folder name. */
export interface KnownProjects {
  byKey: Map<string, string>
  byName: Map<string, string[]>
}

export function makeKnown(paths: Iterable<string>): KnownProjects {
  const byKey = new Map<string, string>()
  const byName = new Map<string, string[]>()
  for (const raw of paths) {
    const p = normalizePath(raw)
    const key = p.toLowerCase()
    if (!p || byKey.has(key)) continue
    byKey.set(key, p)
    const name = (p.split('\\').pop() ?? '').toLowerCase()
    const list = byName.get(name) ?? []
    list.push(p)
    byName.set(name, list)
  }
  return { byKey, byName }
}

function asKnown(known: KnownProjects | Iterable<string> | undefined): KnownProjects {
  if (!known) return makeKnown([])
  if ('byKey' in known) return known
  return makeKnown(known)
}

/**
 * Parent project of a working directory (display casing). Worktrees fold into their project:
 * `<repo>\.claude\worktrees\<name>[\sub]` -> `<repo>`;
 * `<base>\Claude\worktrees\<Project>\<name>[\sub]` -> `<parent of Claude>\<Project>` when that folder (or a
 * single other folder with that name) is known from non-worktree sessions, else just `<Project>`.
 */
export function projectOf(cwd: string, known?: KnownProjects | Iterable<string>): string {
  const idx = asKnown(known)
  const p = normalizePath(cwd)
  const canon = (x: string): string => idx.byKey.get(x.toLowerCase()) ?? x
  const m2 = DOT_CLAUDE_WT.exec(p)
  if (m2 && m2[1]) return canon(m2[1])
  const m1 = CLAUDE_WT.exec(p)
  if (m1 && m1[1] !== undefined && m1[2]) {
    const project = m1[2]
    const candidate = `${m1[1]}\\${project}`
    const exact = idx.byKey.get(candidate.toLowerCase())
    if (exact) return exact
    const byName = idx.byName.get(project.toLowerCase())
    if (byName && byName.length === 1) return byName[0] as string
    return project
  }
  return canon(p)
}

export function lastTime(s: { lastAt: string }): number {
  return Date.parse(s.lastAt) || 0
}

/** Groups by project (case-insensitive key, first-seen display casing); newest activity first. */
export function groupByProject(sessions: Iterable<ChatSession>): ProjectGroup[] {
  const map = new Map<string, ProjectGroup>()
  for (const s of sessions) {
    const key = pathKey(s.project)
    let g = map.get(key)
    if (!g) {
      g = { project: s.project, sessions: [] }
      map.set(key, g)
    }
    g.sessions.push(s)
  }
  const groups = [...map.values()]
  for (const g of groups) g.sessions.sort((a, b) => lastTime(b) - lastTime(a))
  groups.sort((a, b) => lastTime(b.sessions[0] as ChatSession) - lastTime(a.sessions[0] as ChatSession))
  return groups
}
