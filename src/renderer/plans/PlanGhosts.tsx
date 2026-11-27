import type { CSSProperties } from 'react'
import { goalVar } from '../lib/dayLine'
import { DEFAULT_GRID, spanOnDay, type Grid } from '../orazio/layout'
import { formatTime } from '../orazio/dates'
import type { GhostBlock } from './model'
import './plans.css'

export interface PlanGhostsProps {
  /** The day column these belong to. */
  date: string
  blocks: readonly GhostBlock[]
  /** Goal id -> `goal-N`. */
  colours: ReadonlyMap<string, string>
  /** Hours the grid shows (defaults to 06:00-24:00). */
  grid?: Grid
}

/** Preview blocks of a plan drawn inside one day column of the Orazio week (FR-ORA-33): dashed, not interactive. */
export function PlanGhosts({ date, blocks, colours, grid = DEFAULT_GRID }: PlanGhostsProps) {
  const range = grid.end - grid.start
  return (
    <>
      {blocks.map((b) => {
        const span = spanOnDay(b, date)
        if (!span) return null
        const start = Math.min(Math.max(span.startMin, grid.start), grid.end)
        const end = Math.min(Math.max(span.endMin, grid.start), grid.end)
        if (end <= start) return null
        return (
          <div
            key={b.id}
            className="pl-ghost"
            aria-hidden="true"
            style={{ top: `${((start - grid.start) / range) * 100}%`, height: `${((end - start) / range) * 100}%`, '--plan-colour': goalVar(b.goal ? colours.get(b.goal) : undefined) } as CSSProperties}
          >
            <span className="pl-ghost-title">{b.title}</span>
            <span className="pl-ghost-meta num">{`${formatTime(span.startMin)}–${formatTime(span.endMin)}`}</span>
          </div>
        )
      })}
    </>
  )
}
