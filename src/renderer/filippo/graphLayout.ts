/** Graph view of note links (FR-FIL-04): node selection and a fixed-iteration force layout. Pure: no DOM. */
import type { FilippoNote } from '../../shared/filippo'

export const MAX_GRAPH_NODES = 300

export interface GraphNode {
  id: string
  label: string
  degree: number
}
export interface GraphEdge {
  from: string
  to: string
}
export interface Placed extends GraphNode {
  x: number
  y: number
}

/** The linked notes (most connected first, at most `limit`) and the edges between them. */
export function pickGraph(notes: readonly FilippoNote[], edges: readonly GraphEdge[], limit = MAX_GRAPH_NODES): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const known = new Set(notes.map((n) => n.path))
  const valid = edges.filter((e) => e.from !== e.to && known.has(e.from) && known.has(e.to))
  const degree = new Map<string, number>()
  for (const e of valid) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1)
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1)
  }
  const nodes = notes
    .filter((n) => degree.has(n.path))
    .map((n): GraphNode => ({ id: n.path, label: n.name, degree: degree.get(n.path) ?? 0 }))
    .sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
    .slice(0, limit)
  const keep = new Set(nodes.map((n) => n.id))
  return { nodes, edges: valid.filter((e) => keep.has(e.from) && keep.has(e.to)) }
}

/**
 * Fruchterman-Reingold with a fixed number of iterations and a cooling step: no animation loop, the same input gives
 * the same picture. Positions stay inside `[pad, width - pad] x [pad, height - pad]`.
 */
export function layoutGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[], width: number, height: number, iterations = 120, pad = 24): Placed[] {
  const n = nodes.length
  if (n === 0) return []
  const cx = width / 2
  const cy = height / 2
  const radius = Math.max(1, Math.min(width, height) / 2 - pad)
  const x = new Float64Array(n)
  const y = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2
    const ring = radius * (0.35 + 0.6 * (((i * 7919) % 101) / 101))
    x[i] = cx + Math.cos(angle) * ring
    y[i] = cy + Math.sin(angle) * ring
  }
  const index = new Map(nodes.map((node, i) => [node.id, i]))
  const pairs = edges.flatMap((e) => {
    const a = index.get(e.from)
    const b = index.get(e.to)
    return a === undefined || b === undefined ? [] : [[a, b] as const]
  })
  const k = Math.sqrt(((width - 2 * pad) * (height - 2 * pad)) / n) * 0.8
  const dx = new Float64Array(n)
  const dy = new Float64Array(n)
  for (let step = 0; step < iterations; step++) {
    const temperature = (Math.min(width, height) / 8) * (1 - step / iterations)
    dx.fill(0)
    dy.fill(0)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ex = (x[i] ?? 0) - (x[j] ?? 0)
        let ey = (y[i] ?? 0) - (y[j] ?? 0)
        let d = Math.hypot(ex, ey)
        if (d < 0.01) {
          ex = ((i * 31 + j) % 7) - 3 || 1
          ey = ((i + j * 17) % 5) - 2 || 1
          d = Math.hypot(ex, ey)
        }
        const f = (k * k) / (d * d)
        dx[i] = (dx[i] ?? 0) + ex * f
        dy[i] = (dy[i] ?? 0) + ey * f
        dx[j] = (dx[j] ?? 0) - ex * f
        dy[j] = (dy[j] ?? 0) - ey * f
      }
    }
    for (const [a, b] of pairs) {
      const ex = (x[a] ?? 0) - (x[b] ?? 0)
      const ey = (y[a] ?? 0) - (y[b] ?? 0)
      const d = Math.max(0.01, Math.hypot(ex, ey))
      const f = d / k
      dx[a] = (dx[a] ?? 0) - ex * f
      dy[a] = (dy[a] ?? 0) - ey * f
      dx[b] = (dx[b] ?? 0) + ex * f
      dy[b] = (dy[b] ?? 0) + ey * f
    }
    for (let i = 0; i < n; i++) {
      // a light pull to the centre keeps unconnected clusters on screen
      const gx = (dx[i] ?? 0) + (cx - (x[i] ?? 0)) * 0.05
      const gy = (dy[i] ?? 0) + (cy - (y[i] ?? 0)) * 0.05
      const d = Math.max(0.01, Math.hypot(gx, gy))
      const move = Math.min(d, temperature)
      x[i] = Math.min(width - pad, Math.max(pad, (x[i] ?? 0) + (gx / d) * move))
      y[i] = Math.min(height - pad, Math.max(pad, (y[i] ?? 0) + (gy / d) * move))
    }
  }
  return nodes.map((node, i) => ({ ...node, x: x[i] ?? cx, y: y[i] ?? cy }))
}
