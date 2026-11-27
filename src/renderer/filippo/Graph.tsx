import { useMemo, useState } from 'react'
import type { FilippoLinks } from '../../shared/filippo'
import { layoutGraph, pickGraph, type Placed } from './graphLayout'

const W = 900
const H = 600

export interface GraphProps {
  links: FilippoLinks
  /** The open note, drawn with the accent. */
  current: string
  onOpen: (path: string) => void
}

/** The note links as a still picture: fixed layout, no animation. Click or Enter on a node opens the note. */
export function Graph({ links, current, onOpen }: GraphProps) {
  const [hover, setHover] = useState<string | null>(null)
  const { placed, edges, hidden } = useMemo(() => {
    const picked = pickGraph(links.notes, links.edges)
    const linked = new Set(links.edges.flatMap((e) => [e.from, e.to])).size
    return { placed: layoutGraph(picked.nodes, picked.edges, W, H), edges: picked.edges, hidden: Math.max(0, linked - picked.nodes.length) }
  }, [links])

  if (placed.length === 0) {
    return <p className="fil-note">No links between notes yet. Write [[a note name]] inside a note to connect them.</p>
  }

  const at = new Map<string, Placed>(placed.map((p) => [p.id, p]))
  const labelled = (p: Placed): boolean => placed.length <= 60 || p.id === current || p.id === hover || p.degree >= 4
  const neighbour = (p: Placed): boolean => hover !== null && edges.some((e) => (e.from === hover && e.to === p.id) || (e.to === hover && e.from === p.id))

  return (
    <div className="fil-graph">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Graph of ${placed.length} linked notes`}>
        <g className="fil-graph-edges">
          {edges.map((e) => {
            const a = at.get(e.from)
            const b = at.get(e.to)
            if (!a || !b) return null
            const lit = hover !== null && (e.from === hover || e.to === hover)
            return <line key={`${e.from}>${e.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-lit={lit || undefined} />
          })}
        </g>
        <g>
          {placed.map((p) => (
            <g
              key={p.id}
              className="fil-node"
              transform={`translate(${p.x} ${p.y})`}
              tabIndex={0}
              role="button"
              aria-label={`${p.label}, ${p.degree} links`}
              aria-current={p.id === current ? 'true' : undefined}
              data-current={p.id === current || undefined}
              data-near={neighbour(p) || undefined}
              onClick={() => onOpen(p.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpen(p.id)
                }
              }}
              onMouseEnter={() => setHover(p.id)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(p.id)}
              onBlur={() => setHover(null)}
            >
              <circle className="fil-node-hit" r="22" />
              <circle className="fil-node-dot" r={4 + Math.min(6, p.degree)} />
              {labelled(p) ? (
                <text y={-12 - Math.min(6, p.degree)} textAnchor="middle">
                  {p.label}
                </text>
              ) : null}
            </g>
          ))}
        </g>
      </svg>
      {hidden > 0 ? <p className="fil-note">{hidden} more linked notes are not drawn: the picture shows the 300 most connected.</p> : null}
      {links.truncated ? <p className="fil-note">This folder has more notes than Filippo reads at once; the picture is incomplete.</p> : null}
    </div>
  )
}
