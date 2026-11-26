import type { GraphEdge, GraphNode, SetupGraph, SetupScan } from './types'

const nameRes = new Map<string, RegExp>()

/**
 * True when `text` refers to `name` on purpose: in backticks, as `/name`, followed by the word skill/agent, or
 * (for distinctive names containing a hyphen or colon) as a whole word. Plain common words never match.
 */
export function mentions(text: string, name: string): boolean {
  if (!name) return false
  let re = nameRes.get(name)
  if (!re) {
    const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const parts = [
      '`' + n + '`',
      `(?<![\\w/])/${n}(?![\\w-])`,
      `(?<![\\w-])${n}\\s+(?:skill|agent)\\b`,
    ]
    if (/[-:]/.test(name)) parts.push(`(?<![\\w-])${n}(?![\\w-])`)
    re = new RegExp(parts.join('|'), 'i')
    nameRes.set(name, re)
  }
  return re.test(text)
}

const DESC_MAX = 200

function clip(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

/**
 * Builds the instructions graph (FR-CLA-05/06). Dashed (`decides`) edges are description-based, solid (`always`)
 * edges are hooks. Project-only nodes carry `scope: 'project'`. Hook matchers point at `tool` nodes.
 */
export function buildGraph(scan: SetupScan, view: 'global' | 'project' = 'project'): SetupGraph {
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const edgeKeys = new Set<string>()
  const addEdge = (from: string, to: string, kind: GraphEdge['kind']): void => {
    if (from === to) return
    const k = `${from}|${to}|${kind}`
    if (edgeKeys.has(k)) return
    edgeKeys.add(k)
    edges.push({ from, to, kind })
  }

  const skillNodes: { id: string; name: string; body: string }[] = []
  for (const s of scan.skills) {
    const id = `skill:${s.scope}:${s.name}`
    nodes.push({ id, kind: 'skill', label: s.name, scope: s.scope, source: s.source, description: clip(s.description, DESC_MAX) })
    skillNodes.push({ id, name: s.name, body: s.body })
  }
  const agentNodes: { id: string; name: string }[] = []
  for (const a of scan.agents) {
    const id = `agent:${a.scope}:${a.name}`
    nodes.push({ id, kind: 'agent', label: a.name, scope: a.scope, source: a.source, description: clip(a.description, DESC_MAX) })
    agentNodes.push({ id, name: a.name })
  }
  const targets = [...skillNodes, ...agentNodes]
  const targetsIn = (text: string): string[] =>
    targets.filter((t) => mentions(text, t.name)).map((t) => t.id)

  for (const md of scan.claudeMds) {
    const mdId = `claude-md:${md.scope}`
    nodes.push({ id: mdId, kind: 'claude-md', label: md.scope === 'global' ? 'Global CLAUDE.md' : 'Project CLAUDE.md', scope: md.scope, source: md.source })
    for (const r of md.rules) {
      const id = `rule:${md.scope}:${r.line}`
      nodes.push({ id, kind: 'rule', label: clip(r.text, 160), scope: md.scope, source: md.source, line: r.line })
      for (const t of targetsIn(r.text)) addEdge(id, t, 'decides')
    }
    for (const d of md.decisions) {
      const id = `decision:${d.id}`
      nodes.push({ id, kind: 'decision', label: clip(`When ${d.when}, ${d.action}`, 160), scope: md.scope, source: md.source })
      for (const t of targetsIn(d.action)) addEdge(id, t, 'decides')
    }
  }

  for (const s of skillNodes) {
    for (const t of skillNodes) if (t.id !== s.id && mentions(s.body, t.name)) addEdge(s.id, t.id, 'decides')
  }

  const toolScope = new Map<string, GraphNode['scope']>()
  for (const h of scan.hooks) {
    const id = `hook:${h.scope}:${h.source}:${h.index}`
    nodes.push({
      id,
      kind: 'hook',
      label: clip(`${h.event} ${h.matcher || '*'}: ${h.command}`, 120),
      scope: h.scope,
      source: h.source,
    })
    const names = h.matcher.trim() === '' ? ['*'] : h.matcher.split('|').map((x) => x.trim()).filter(Boolean)
    for (const n of names) {
      if (!toolScope.has(n)) toolScope.set(n, h.scope)
      addEdge(id, `tool:${n}`, 'always')
    }
  }
  for (const [n, scope] of toolScope) {
    nodes.push({ id: `tool:${n}`, kind: 'tool', label: n === '*' ? 'Every tool' : n, scope, source: '' })
  }

  if (view === 'global') {
    const keep = new Set(nodes.filter((n) => n.scope === 'global').map((n) => n.id))
    return {
      nodes: nodes.filter((n) => keep.has(n.id)),
      edges: edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    }
  }
  return { nodes, edges }
}
