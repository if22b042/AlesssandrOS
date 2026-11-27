import { useMemo, useState } from 'react'
import type { ClaudioSetupResponse } from '../../main/wiring/types'
import {
  KIND_LABEL,
  NODE_H,
  NODE_W,
  edgeKey,
  edgePath,
  layoutGraph,
  pathThrough,
  shorten,
  withContainment,
  type Lit,
} from './model'

export interface SetupGraphProps {
  setup: ClaudioSetupResponse
  /** Nodes lit by "What would happen?"; null when no answer is shown. */
  answer: Lit | null
  selected: string | null
  onSelect: (id: string | null) => void
}

/** The setup as a graph in columns by kind. Hover or focus lights a node's whole path; a click opens its details. */
export function SetupGraph({ setup, answer, selected, onSelect }: SetupGraphProps) {
  const [active, setActive] = useState<string | null>(null)
  const layout = useMemo(() => layoutGraph(setup.graph.nodes, withContainment(setup.graph.nodes, setup.graph.edges)), [setup])
  const focusId = active ?? selected
  const lit: Lit | null = useMemo(() => answer ?? (focusId !== null ? pathThrough(focusId, layout.edges) : null), [answer, focusId, layout.edges])
  const asking = answer !== null

  if (layout.nodes.length === 0) return null
  const edgeCount = layout.edges.length

  return (
    <div className="cl-graph-scroll" tabIndex={-1}>
      <svg
        className="cl-graph"
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="group"
        aria-label={`Setup graph: ${layout.nodes.length} nodes, ${edgeCount} links`}
      >
        {layout.columns.map((c) => (
          <text key={c.title} className="cl-col-title" x={c.x} y={20}>
            {c.title}
          </text>
        ))}
        <g className="cl-edges">
          {layout.edges.map((e) => {
            const from = layout.byId.get(e.from)
            const to = layout.byId.get(e.to)
            if (!from || !to) return null
            const on = lit?.edges.has(edgeKey(e)) === true
            return (
              <path
                key={`${edgeKey(e)}:${e.kind}`}
                className="cl-edge"
                data-kind={e.kind}
                data-lit={on || undefined}
                data-asking={(on && asking) || undefined}
                data-dim={(lit !== null && !on) || undefined}
                d={edgePath(from, to)}
              />
            )
          })}
        </g>
        {layout.nodes.map(({ node, x, y }) => {
          const on = lit?.nodes.has(node.id) === true
          const kind = KIND_LABEL[node.kind]
          const label = shorten(node.label, 30)
          return (
            <g
              key={node.id}
              className="cl-node"
              transform={`translate(${x} ${y})`}
              tabIndex={0}
              role="button"
              aria-pressed={selected === node.id}
              aria-label={`${kind}: ${shorten(node.label, 120)}${node.scope === 'project' ? ', project only' : ''}`}
              data-lit={on || undefined}
              data-asking={(on && asking) || undefined}
              data-dim={(lit !== null && !on) || undefined}
              data-selected={selected === node.id || undefined}
              onMouseEnter={() => setActive(node.id)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(node.id)}
              onBlur={() => setActive(null)}
              onClick={() => onSelect(selected === node.id ? null : node.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelect(selected === node.id ? null : node.id)
                }
              }}
            >
              <rect className="cl-node-box" width={NODE_W} height={NODE_H} />
              <text className="cl-node-title" x={12} y={24}>
                {label}
              </text>
              <text className="cl-node-kind" x={12} y={44}>
                {kind}
              </text>
              {node.scope === 'project' ? (
                <text className="cl-node-kind" x={NODE_W - 12} y={44} textAnchor="end">
                  project
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
