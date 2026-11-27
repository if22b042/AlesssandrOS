import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Block } from '../../shared/types'
import { allDayRange, dayCount, daysLabel, rangeLabel } from './allDay'
import { dateOf, formatTime, minutesOf } from './dates'
import { durationLabel, formatDayMonth, KIND_LABELS, statusLabel, weekdayName } from './format'
import { placeCard } from './layout'
import { awayLabel } from './tasks'

export interface HoverCardProps {
  block: Block
  /** Where the block sits on screen. */
  anchor: DOMRect
  goal: string | undefined
  /** CSS colour of the goal (a `var(--goal-N)`). */
  colour: string
  notes: string
}

/** Details of a block after a short hover or keyboard focus. Not interactive: the block's own label carries the same facts. */
export function HoverCard({ block, anchor, goal, colour, notes }: HoverCardProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setAt(placeCard(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }))
  }, [anchor, block.id])

  const day = dateOf(block.start)
  const range = allDayRange(block)
  const minutes = (Date.parse(block.end) - Date.parse(block.start)) / 60_000
  const status = statusLabel(block.status)
  const away = awayLabel(block)
  const lines = notes.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2)

  return (
    <div ref={ref} className="wk-card" aria-hidden="true" style={{ left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? 'visible' : 'hidden', '--block-colour': colour } as CSSProperties}>
      <p className="wk-card-title">
        {block.title}
        {block.taskId ? <span className="wk-block-tag">Task</span> : null}
      </p>
      {block.allDay === true ? (
        <>
          <p className="wk-card-line num">{`${rangeLabel(range)}${dayCount(range) === 1 ? `, ${daysLabel(1)}` : ''}`}</p>
          <p className="wk-card-line">
            <span className="wk-card-dot" />
            {goal ?? 'No goal'}
            {` · ${block.free === true ? 'Does not block planning' : 'Blocks planning'}`}
          </p>
        </>
      ) : (
        <>
          <p className="wk-card-line num">{`${weekdayName(day)} ${formatDayMonth(day)}, ${formatTime(minutesOf(block.start))} to ${formatTime(minutesOf(block.end))}, ${durationLabel(minutes)}`}</p>
          <p className="wk-card-line">
            <span className="wk-card-dot" />
            {goal ?? 'No goal'}
            {` · ${KIND_LABELS[block.kind]}`}
            {status ? ` · ${status}` : ''}
          </p>
        </>
      )}
      {block.location ? <p className="wk-card-line">{block.location}</p> : null}
      {away ? <p className="wk-card-line">{away}</p> : null}
      {lines.map((line, i) => (
        <p key={i} className="wk-card-note">
          {line}
        </p>
      ))}
    </div>
  )
}
