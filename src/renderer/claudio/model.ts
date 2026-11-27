/** Pure logic for the Claudio screens: titles, grouping, graph layout and paths, usage series. No DOM. */
import type { ChatFolder, ChatOrgData, ChatSession, ProjectGroup } from '../../main/chats/types'
import type { GraphEdge, GraphNode, NodeKind } from '../../main/claudio/types'
import type { ClaudioSetupResponse, ClaudioSplitTokens, ClaudioTokens, ClaudioUsageResponse } from '../../main/wiring/types'

// ---------------------------------------------------------------- chats

const TITLE_MAX = 80

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** Custom title, else the generated one (only while it still matches the chat), else the first user text, trimmed. */
export function chatTitle(s: ChatSession, org: ChatOrgData): string {
  const custom = org.customTitles[s.id]?.trim()
  if (custom) return clip(custom, TITLE_MAX)
  const gen = org.generated[s.id]
  if (gen && gen.lastAt === s.lastAt && gen.title.trim()) return clip(gen.title.trim(), TITLE_MAX)
  const first = s.firstUserText.replace(/\s+/g, ' ').trim()
  return first ? clip(first, TITLE_MAX) : 'Untitled chat'
}

export function projectName(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || path
}

/** "3 min ago", "2 h ago", "5 days ago", else the date. */
export function activityText(iso: string, now: Date): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return 'unknown'
  const minutes = Math.max(0, Math.round((now.getTime() - then) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 14) return `${days} days ago`
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(then))
}

export interface ChatFilter {
  /** Project path, or null for all projects. */
  project: string | null
  /** Folder id, 'none' for chats in no folder, or null for everything. */
  folder: string | null
}

/** Applies the project and folder filters; groups left empty disappear. */
export function filterGroups(groups: ProjectGroup[], org: ChatOrgData, filter: ChatFilter): ProjectGroup[] {
  const out: ProjectGroup[] = []
  for (const g of groups) {
    if (filter.project !== null && g.project !== filter.project) continue
    const sessions = g.sessions.filter((s) => {
      if (filter.folder === null) return true
      const f = org.chatFolder[s.id]
      return filter.folder === 'none' ? f === undefined : f === filter.folder
    })
    if (sessions.length > 0) out.push({ project: g.project, sessions })
  }
  return out
}

export function folderCounts(groups: ProjectGroup[], org: ChatOrgData): { all: number; none: number; byFolder: Record<string, number> } {
  let all = 0
  let none = 0
  const byFolder: Record<string, number> = {}
  for (const g of groups)
    for (const s of g.sessions) {
      all++
      const f = org.chatFolder[s.id]
      if (f === undefined) none++
      else byFolder[f] = (byFolder[f] ?? 0) + 1
    }
  return { all, none, byFolder }
}

export function folderName(folders: ChatFolder[], id: string | undefined): string | null {
  return id === undefined ? null : (folders.find((f) => f.id === id)?.name ?? null)
}

// ---------------------------------------------------------------- setup graph

export const KIND_LABEL: Record<NodeKind, string> = {
  'claude-md': 'CLAUDE.md',
  rule: 'Rule',
  decision: 'Decision',
  skill: 'Skill',
  agent: 'Agent',
  hook: 'Hook',
  tool: 'Tool',
}

const COLUMN_OF: Record<NodeKind, number> = { 'claude-md': 0, rule: 1, decision: 1, skill: 2, agent: 3, hook: 3, tool: 4 }
const COLUMN_TITLE = ['CLAUDE.md files', 'Rules and decisions', 'Skills', 'Agents and hooks', 'Tools']

export const NODE_W = 232
export const NODE_H = 60
const COL_GAP = 88
const ROW_GAP = 12
const HEAD_H = 36
const PAD = 8

export interface PlacedNode {
  node: GraphNode
  x: number
  y: number
}
export interface PlacedColumn {
  title: string
  x: number
}
export interface GraphLayout {
  width: number
  height: number
  columns: PlacedColumn[]
  nodes: PlacedNode[]
  /** Edges with every endpoint present, in drawing order. */
  edges: GraphEdge[]
  byId: Map<string, PlacedNode>
}

/**
 * Adds the edges the scan does not carry: a CLAUDE.md is always in context, so it reaches each of its rules and
 * decisions with a solid line.
 */
export function withContainment(nodes: GraphNode[], edges: GraphEdge[]): GraphEdge[] {
  const mds = new Set(nodes.filter((n) => n.kind === 'claude-md').map((n) => n.id))
  const extra: GraphEdge[] = []
  for (const n of nodes) {
    if (n.kind !== 'rule' && n.kind !== 'decision') continue
    const md = `claude-md:${n.scope}`
    if (mds.has(md)) extra.push({ from: md, to: n.id, kind: 'always' })
  }
  return [...extra, ...edges]
}

/** Columns by kind (empty columns are dropped), nodes stacked in scan order, square cards of one size. */
export function layoutGraph(nodes: GraphNode[], edges: GraphEdge[]): GraphLayout {
  const used = [...new Set(nodes.map((n) => COLUMN_OF[n.kind]))].sort((a, b) => a - b)
  const slot = new Map(used.map((c, i) => [c, i]))
  const rows = used.map(() => 0)
  const placed: PlacedNode[] = []
  const byId = new Map<string, PlacedNode>()
  for (const node of nodes) {
    const col = slot.get(COLUMN_OF[node.kind]) ?? 0
    const row = rows[col] ?? 0
    rows[col] = row + 1
    const p: PlacedNode = { node, x: PAD + col * (NODE_W + COL_GAP), y: HEAD_H + row * (NODE_H + ROW_GAP) }
    placed.push(p)
    byId.set(node.id, p)
  }
  const tallest = Math.max(0, ...rows)
  return {
    width: PAD * 2 + used.length * NODE_W + Math.max(0, used.length - 1) * COL_GAP,
    height: HEAD_H + Math.max(1, tallest) * (NODE_H + ROW_GAP),
    columns: used.map((c, i) => ({ title: COLUMN_TITLE[c] ?? '', x: PAD + i * (NODE_W + COL_GAP) })),
    nodes: placed,
    edges: edges.filter((e) => byId.has(e.from) && byId.has(e.to)),
    byId,
  }
}

/** SVG path for an edge: right side of the source to the left side of the target, looping outside for same-column links. */
export function edgePath(from: PlacedNode, to: PlacedNode): string {
  const y1 = from.y + NODE_H / 2
  const y2 = to.y + NODE_H / 2
  if (to.x > from.x) {
    const x1 = from.x + NODE_W
    const mid = (to.x - x1) / 2
    return `M${x1} ${y1} C${x1 + mid} ${y1} ${to.x - mid} ${y2} ${to.x} ${y2}`
  }
  const x1 = from.x + NODE_W
  const bend = x1 + COL_GAP / 2
  return `M${x1} ${y1} C${bend} ${y1} ${bend} ${y2} ${x1} ${y2}`
}

export const edgeKey = (e: Pick<GraphEdge, 'from' | 'to'>): string => `${e.from}>${e.to}`

export interface Lit {
  nodes: Set<string>
  edges: Set<string>
}

/** The whole path through a node: everything it leads to and everything that leads to it. */
export function pathThrough(id: string, edges: GraphEdge[]): Lit {
  const nodes = new Set<string>([id])
  const lit = new Set<string>()
  for (const dir of ['out', 'in'] as const) {
    const queue = [id]
    const seen = new Set<string>([id])
    while (queue.length > 0) {
      const at = queue.shift() as string
      for (const e of edges) {
        const [near, far] = dir === 'out' ? [e.from, e.to] : [e.to, e.from]
        if (near !== at) continue
        lit.add(edgeKey(e))
        nodes.add(far)
        if (!seen.has(far)) {
          seen.add(far)
          queue.push(far)
        }
      }
    }
  }
  return { nodes, edges: lit }
}

/** The answer of "what would happen": the returned nodes, and every edge that joins two of them. */
export function litFromPath(path: string[], edges: GraphEdge[]): Lit {
  const nodes = new Set(path)
  return { nodes, edges: new Set(edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)).map(edgeKey)) }
}

export function shorten(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}

export interface NodeDetail {
  title: string
  kind: string
  scope: 'global' | 'project'
  source: string
  /** Labelled blocks of text: description, exact rule, hook command. */
  parts: { label: string; text: string }[]
}

/** What the side panel shows for a node, with the exact rule text taken from the scan, not the clipped label. */
export function nodeDetail(node: GraphNode, setup: ClaudioSetupResponse): NodeDetail {
  const parts: NodeDetail['parts'] = []
  let title = node.label
  if (node.kind === 'rule') {
    const rule = setup.claudeMds.find((m) => m.source === node.source)?.rules.find((r) => r.line === node.line)
    parts.push({ label: node.line !== undefined ? `Rule text, line ${node.line}` : 'Rule text', text: rule?.text ?? node.label })
  } else if (node.kind === 'decision') {
    const decision = setup.claudeMds.flatMap((m) => m.decisions).find((d) => `decision:${d.id}` === node.id)
    if (decision) {
      title = 'Decision'
      parts.push({ label: 'When', text: decision.when }, { label: 'Then', text: decision.action })
    } else parts.push({ label: 'Decision', text: node.label })
  } else if (node.kind === 'hook') {
    const hook = setup.hooks.find((h) => `hook:${h.scope}:${h.source}:${h.index}` === node.id)
    if (hook) {
      title = `${hook.event} hook`
      parts.push({ label: 'Runs on', text: hook.matcher === '' ? 'every tool' : hook.matcher }, { label: 'Command', text: hook.command })
    }
  } else if (node.kind === 'tool') {
    parts.push({ label: 'Tool', text: node.id.slice('tool:'.length) === '*' ? 'Hooks with no matcher run for every tool.' : `Hooks can run around ${node.label}.` })
  } else if (node.description) {
    parts.push({ label: 'Description', text: node.description })
  }
  return { title, kind: KIND_LABEL[node.kind], scope: node.scope, source: node.source, parts }
}

/** The calm sentence for a what-would-happen failure; the Claude CLI being absent is not an error. */
export function wwhFailure(message: string): { calm: boolean; text: string } {
  if (/not found|not installed|queued/i.test(message)) {
    return { calm: true, text: 'Claude is not installed on this computer, so this cannot be answered yet. The graph still shows your setup.' }
  }
  return { calm: false, text: message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^claudio:what-would-happen: /, '') }
}

// ---------------------------------------------------------------- usage

export const totalOf = (t: ClaudioTokens): number => t.input + t.output + t.cacheCreation + t.cacheRead
export const splitTotal = (s: ClaudioSplitTokens): number => totalOf(s.foreground) + totalOf(s.background)

/** `n` consecutive Vienna calendar days ending at `now`, oldest first (YYYY-MM-DD). */
export function lastDays(now: Date, n: number): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' })
  const today = fmt.format(now)
  const base = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)))
  return Array.from({ length: n }, (_, i) => new Date(base - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

export interface DayBar {
  day: string
  foreground: number
  background: number
}

/** One bar per day of the range, zero where nothing was used. */
export function dayBars(days: string[], byDay: ClaudioUsageResponse['byDay']): DayBar[] {
  return days.map((day) => {
    const t = byDay[day]
    return { day, foreground: t ? totalOf(t.foreground) : 0, background: t ? totalOf(t.background) : 0 }
  })
}

/** 1 234 -> "1.2 k tokens" style short figure; the unit is added by the caller. */
export function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(n >= 1e10 ? 0 : 1)} B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 1e7 ? 0 : 1)} M`
  if (n >= 10_000) return `${Math.round(n / 1000)} k`
  if (n >= 1000) return `${(n / 1000).toFixed(1)} k`
  return String(Math.round(n))
}

export const formatCount = (n: number): string => new Intl.NumberFormat('en-GB').format(Math.round(n))

export const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`

export interface ProjectRow {
  project: string
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  total: number
  background: number
}

/** Per-project table rows, largest first. */
export function projectRows(byProject: ClaudioUsageResponse['byProject']): ProjectRow[] {
  return Object.entries(byProject)
    .map(([project, s]) => ({
      project,
      input: s.foreground.input + s.background.input,
      output: s.foreground.output + s.background.output,
      cacheWrite: s.foreground.cacheCreation + s.background.cacheCreation,
      cacheRead: s.foreground.cacheRead + s.background.cacheRead,
      total: splitTotal(s),
      background: totalOf(s.background),
    }))
    .sort((a, b) => b.total - a.total || a.project.localeCompare(b.project))
}

/** "27 Nov" for a YYYY-MM-DD day. */
export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
}
