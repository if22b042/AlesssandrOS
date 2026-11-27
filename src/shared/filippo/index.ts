/**
 * Filippo (file explorer): pure types and wiki-link helpers shared by main and renderer. No Node, no DOM.
 * Paths are always relative to a root, with `/` separators and no leading slash; '' is the root itself.
 */

/** `data` = the data folder; otherwise a Fabio project id. */
export interface FilippoRoot {
  id: string
  name: string
  kind: 'data' | 'project'
  /** Absolute folder (display only). */
  folder: string
}

export interface FilippoEntry {
  name: string
  path: string
  dir: boolean
  /** Bytes; 0 for folders. */
  size: number
}

export interface FilippoNote {
  path: string
  /** File name without `.md`. */
  name: string
}

export interface FilippoBacklink {
  from: string
  /** The line that holds the link, trimmed. */
  excerpt: string
}

export interface FilippoLinks {
  notes: FilippoNote[]
  /** Resolved links only (note path -> note path), one per pair. */
  edges: { from: string; to: string }[]
  /** Keyed by the target note's path. */
  backlinks: Record<string, FilippoBacklink[]>
  /** True when the walk stopped at the file limit. */
  truncated: boolean
}

export interface FilippoHit {
  path: string
  name: string
  kind: 'name' | 'content'
  /** The matching line for content hits. */
  line?: string
}

export const FILIPPO_IGNORED = ['node_modules', '.git', '.venv', 'out', 'dist', '_trash'] as const
export const FILIPPO_MAX_NOTE_BYTES = 1024 * 1024

export const isMarkdownPath = (path: string): boolean => /\.md$/i.test(path)

/** `notes/Idea.md` -> `Idea`. */
export function noteName(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return base.replace(/\.md$/i, '')
}

export interface WikiLink {
  /** Target name as written, without alias and heading. */
  name: string
  alias: string | null
  /** The raw text between the brackets. */
  raw: string
}

const FENCE = /^(```|~~~)/

/** Replaces fenced code blocks and inline code with blanks so links inside them are not counted. */
function withoutCode(text: string): string {
  let fenced = false
  return text
    .split('\n')
    .map((line) => {
      if (FENCE.test(line.trim())) {
        fenced = !fenced
        return ''
      }
      return fenced ? '' : line.replace(/`[^`\n]*`/g, '')
    })
    .join('\n')
}

/** Every `[[name]]` / `[[name|alias]]` / `[[name#heading]]` in a Markdown text, in order. */
export function extractWikiLinks(text: string): WikiLink[] {
  const out: WikiLink[] = []
  for (const m of withoutCode(text).matchAll(/\[\[([^\][\n]{1,200})\]\]/g)) {
    const raw = m[1] ?? ''
    const bar = raw.indexOf('|')
    const target = (bar === -1 ? raw : raw.slice(0, bar)).split('#')[0]?.trim() ?? ''
    if (target === '') continue
    out.push({ name: target, alias: bar === -1 ? null : raw.slice(bar + 1).trim() || null, raw })
  }
  return out
}

/** Resolves a link name to a note path: case-insensitive name match, shortest path wins; a full path also works. */
export function resolveWikiLink(name: string, notes: readonly FilippoNote[]): string | null {
  const wanted = name.trim().replace(/\.md$/i, '').toLowerCase()
  if (wanted === '') return null
  let best: FilippoNote | null = null
  for (const note of notes) {
    const full = note.path.replace(/\.md$/i, '').toLowerCase()
    if (note.name.toLowerCase() !== wanted && full !== wanted) continue
    if (best === null || note.path.length < best.path.length || (note.path.length === best.path.length && note.path < best.path)) best = note
  }
  return best?.path ?? null
}

/** Note names that start with `prefix` (case-insensitive), for the `[[` autocomplete; names deduplicated. */
export function suggestNotes(prefix: string, notes: readonly FilippoNote[], limit = 8): FilippoNote[] {
  const p = prefix.trim().toLowerCase()
  const seen = new Set<string>()
  const starts: FilippoNote[] = []
  const contains: FilippoNote[] = []
  for (const note of notes) {
    const n = note.name.toLowerCase()
    if (seen.has(n)) continue
    const at = n.indexOf(p)
    if (at === -1) continue
    seen.add(n)
    ;(at === 0 ? starts : contains).push(note)
  }
  const byName = (a: FilippoNote, b: FilippoNote): number => a.name.localeCompare(b.name)
  return [...starts.sort(byName), ...contains.sort(byName)].slice(0, limit)
}

/** Links index from note texts: resolved edges and backlinks with an excerpt line. Pure; main feeds it file contents. */
export function buildLinks(notes: readonly FilippoNote[], textOf: (path: string) => string, truncated = false): FilippoLinks {
  const edges: { from: string; to: string }[] = []
  const backlinks: Record<string, FilippoBacklink[]> = {}
  for (const note of notes) {
    const text = textOf(note.path)
    if (!text.includes('[[')) continue
    const seen = new Set<string>()
    for (const link of extractWikiLinks(text)) {
      const to = resolveWikiLink(link.name, notes)
      if (to === null || to === note.path || seen.has(to)) continue
      seen.add(to)
      edges.push({ from: note.path, to })
      const line = text.split('\n').find((l) => l.includes(`[[${link.raw}]]`)) ?? ''
      ;(backlinks[to] ??= []).push({ from: note.path, excerpt: line.trim().slice(0, 160) })
    }
  }
  return { notes: [...notes], edges, backlinks, truncated }
}

/** Search over note texts: name hits first, then the first matching line of each note. */
export function searchNotes(notes: readonly FilippoNote[], textOf: (path: string) => string, query: string, limit = 50): FilippoHit[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const names: FilippoHit[] = []
  const contents: FilippoHit[] = []
  for (const note of notes) {
    if (note.path.toLowerCase().includes(q)) {
      names.push({ path: note.path, name: note.name, kind: 'name' })
      continue
    }
    const line = textOf(note.path)
      .split('\n')
      .find((l) => l.toLowerCase().includes(q))
    if (line !== undefined) contents.push({ path: note.path, name: note.name, kind: 'content', line: line.trim().slice(0, 160) })
  }
  return [...names, ...contents].slice(0, limit)
}
