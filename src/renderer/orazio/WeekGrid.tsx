import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import type { Block, Constraint, Milestone } from '../../shared/types'
import { goalVar } from '../lib/dayLine'
import { dateOf, formatTime, minutesOf } from './dates'
import { createSpan, endMinutes, minutesAtOffset, movedTimes, resizedTimes, SNAP, type DaySpan, type Times } from './drag'
import { dayNumber, statusLabel, timeRange, weekdayLabel, weekdayName, formatDayMonth } from './format'
import { GRID_END, GRID_START, layoutDay, spanOnDay, windowBox, windowsOnDay, type Placement, type Span } from './layout'
import { awayLabel } from './tasks'
import { PlanGhosts } from '../plans/PlanGhosts'
import type { GhostBlock } from '../plans/model'

export interface WeekGridProps {
  /** One date for the day view, seven for the week view. */
  dates: string[]
  today: string
  nowMs: number
  /** Concrete blocks (series already expanded) for the visible dates. */
  blocks: Block[]
  /** Goal id -> `goal-N`. */
  colours: ReadonlyMap<string, string>
  constraints: Constraint[]
  milestones: Milestone[]
  selectedId: string | null
  /** Span of the block being created in the editor, drawn as a draft. */
  draft: DaySpan | null
  onCreate: (span: DaySpan) => void
  onOpen: (block: Block) => void
  onChange: (block: Block, times: Times) => void
  onOpenDay?: (date: string) => void
  onOpenMilestone?: (milestone: Milestone) => void
  /** Blocks of a plan preview, drawn dashed over the day columns (FR-ORA-33). */
  planGhosts?: readonly GhostBlock[]
  /** Where a task being dragged from the Tasks panel would land (FR-ORA-19). */
  taskGhost?: TaskGhost | null
}

export interface TaskGhost {
  date: string
  startMin: number
  endMin: number
  state: 'ok' | 'warn' | 'refused'
  /** Text for the states that are not plain ok, so colour is never the only cue. */
  label: string | null
}

type DragState =
  | { mode: 'create'; pointerId: number; startX: number; startY: number; moved: boolean; anchorMin: number; anchorDate: string; span: DaySpan }
  | {
      mode: 'move' | 'resize'
      pointerId: number
      startX: number
      startY: number
      moved: boolean
      anchorMin: number
      anchorIndex: number
      block: Block
      times: Times
    }

const HOURS = Array.from({ length: (GRID_END - GRID_START) / 60 }, (_, i) => GRID_START / 60 + i)
const DRAG_THRESHOLD = 4

function shortRange(startMin: number, endMin: number): string {
  return `${formatTime(startMin)}–${formatTime(endMin === 1440 ? 1440 : endMin)}`
}

function locate(root: HTMLElement, clientX: number): { date: string; index: number; top: number; height: number } | null {
  const cols = Array.from(root.querySelectorAll<HTMLElement>('[data-date]'))
  if (cols.length === 0) return null
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  cols.forEach((col, i) => {
    const rect = col.getBoundingClientRect()
    const distance = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0
    if (distance < bestDistance) {
      best = i
      bestDistance = distance
    }
  })
  const col = cols[best]
  if (!col) return null
  const rect = col.getBoundingClientRect()
  return { date: col.dataset['date'] ?? '', index: best, top: rect.top, height: rect.height }
}

export function WeekGrid(props: WeekGridProps) {
  const { dates, today, nowMs, blocks, colours, constraints, milestones, selectedId, draft, onCreate, onOpen, onChange, onOpenDay, onOpenMilestone, planGhosts, taskGhost } = props
  const [drag, setDrag] = useState<DragState | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dragging = drag !== null

  const columns = useMemo(() => {
    const byId = new Map<string, Block>()
    const placed = new Map<string, Placement[]>()
    for (const date of dates) {
      const spans: Span[] = []
      for (const block of blocks) {
        const span = spanOnDay(block, date)
        if (span) {
          spans.push(span)
          byId.set(block.id, block)
        }
      }
      placed.set(date, layoutDay(spans))
    }
    return { byId, placed }
  }, [dates, blocks])

  const first = dates[0] ?? ''
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const nowMin = minutesOf(Date.now())
    const target = dates.includes(dateOf(Date.now())) ? Math.max(GRID_START, nowMin - 90) : 8 * 60
    const body = el.firstElementChild
    el.scrollTop = body instanceof HTMLElement ? ((target - GRID_START) / (GRID_END - GRID_START)) * body.offsetHeight : 0
  }, [first, dates])

  useEffect(() => {
    if (!dragging) return
    function onKey(e: globalThis.KeyboardEvent): void {
      if (e.key === 'Escape') setDrag(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dragging])

  function onPointerDown(e: PointerEvent<HTMLDivElement>): void {
    if (e.button !== 0 || drag) return
    const target = e.target as HTMLElement
    const col = target.closest<HTMLElement>('[data-date]')
    if (!col) return
    const rect = col.getBoundingClientRect()
    const anchorMin = minutesAtOffset(e.clientY - rect.top, rect.height)
    const base = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false, anchorMin }
    const blockEl = target.closest<HTMLElement>('[data-block-id]')
    if (blockEl) {
      const block = columns.byId.get(blockEl.dataset['blockId'] ?? '')
      if (!block) return
      const mode = target.closest('[data-resize]') ? 'resize' : 'move'
      setDrag({ ...base, mode, anchorIndex: dates.indexOf(col.dataset['date'] ?? ''), block, times: { start: block.start, end: block.end } })
    } else {
      const date = col.dataset['date'] ?? ''
      setDrag({ ...base, mode: 'create', anchorDate: date, span: createSpan(date, anchorMin, anchorMin) })
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>): void {
    if (!drag || drag.pointerId !== e.pointerId) return
    const moved = drag.moved || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD
    if (!moved) return
    const where = locate(e.currentTarget, e.clientX)
    if (!where) return
    const current = minutesAtOffset(e.clientY - where.top, where.height)
    if (drag.mode === 'create') {
      setDrag({ ...drag, moved, span: createSpan(drag.anchorDate, drag.anchorMin, current) })
    } else if (drag.mode === 'move') {
      setDrag({ ...drag, moved, times: movedTimes(drag.block.start, drag.block.end, current - drag.anchorMin, where.index - drag.anchorIndex) })
    } else {
      setDrag({ ...drag, moved, times: resizedTimes(drag.block.start, drag.block.end, current) })
    }
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>): void {
    if (!drag || drag.pointerId !== e.pointerId) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const done = drag
    setDrag(null)
    if (done.mode === 'create') onCreate(done.span)
    else if (!done.moved) onOpen(done.block)
    else if (done.times.start !== done.block.start || done.times.end !== done.block.end) onChange(done.block, done.times)
  }

  function onBlockKeyDown(e: KeyboardEvent<HTMLDivElement>, block: Block): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onOpen(block)
      return
    }
    if (!e.altKey) return
    const step = e.key === 'ArrowDown' ? SNAP : e.key === 'ArrowUp' ? -SNAP : 0
    const days = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (step === 0 && days === 0) return
    e.preventDefault()
    e.stopPropagation()
    if (e.shiftKey) {
      if (step !== 0) onChange(block, resizedTimes(block.start, block.end, endMinutes(block.start, block.end) + step))
    } else {
      onChange(block, movedTimes(block.start, block.end, step, days))
    }
  }

  function ghostOn(date: string): { startMin: number; endMin: number } | null {
    if (drag?.mode === 'create') return drag.moved && drag.span.date === date ? drag.span : null
    if (drag && drag.moved) return spanOnDay({ id: drag.block.id, ...drag.times }, date)
    if (draft && draft.date === date) return draft
    return null
  }

  const nowMin = minutesOf(nowMs)
  const nowShown = nowMin >= GRID_START && nowMin <= GRID_END
  const single = dates.length === 1

  return (
    <div className="wk" data-single={single || undefined} style={{ '--days': dates.length } as CSSProperties}>
      <div className="wk-head">
        <span className="wk-gutter-head" aria-hidden="true" />
        {dates.map((date) => {
          const here = milestones.filter((m) => m.date === date)
          return (
            <div key={date} className="wk-day" data-today={date === today || undefined}>
              {onOpenDay && !single ? (
                <button type="button" className="wk-day-button" onClick={() => onOpenDay(date)} aria-label={`${weekdayName(date)} ${formatDayMonth(date)}, open day`}>
                  <span className="wk-day-name">{weekdayLabel(date)}</span>
                  <span className="wk-day-num num">{dayNumber(date)}</span>
                </button>
              ) : (
                <p className="wk-day-button">
                  <span className="wk-day-name">{weekdayName(date)}</span>
                  <span className="wk-day-num num">{dayNumber(date)}</span>
                </p>
              )}
              {here.length > 0 ? (
                <ul className="wk-milestones">
                  {here.map((m) => (
                    <li key={m.id} className="wk-milestone" style={{ '--ms-colour': goalVar(m.goal ? colours.get(m.goal) : undefined) } as CSSProperties}>
                      {onOpenMilestone ? (
                        <button type="button" className="wk-milestone-button" onClick={() => onOpenMilestone(m)}>
                          {m.title}
                        </button>
                      ) : (
                        m.title
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )
        })}
      </div>
      <div className="wk-scroll" ref={scrollRef}>
        <div className="wk-body">
          <div className="wk-gutter" aria-hidden="true">
            {HOURS.map((h, i) => (
              <span key={h} className="wk-hour-label num" style={{ top: `${(i / HOURS.length) * 100}%` }}>
                {formatTime(h * 60)}
              </span>
            ))}
          </div>
          <div
            className="wk-cols"
            data-dragging={dragging || undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
          >
            {dates.map((date) => {
              const ghost = ghostOn(date)
              return (
                <div key={date} className="wk-col" data-date={date} data-today={date === today || undefined} role="group" aria-label={`${weekdayName(date)} ${formatDayMonth(date)}`}>
                  {HOURS.map((h, i) => (
                    <span key={h} className="wk-line" style={{ top: `${(i / HOURS.length) * 100}%` }} aria-hidden="true" />
                  ))}
                  {windowsOnDay(constraints, date).map((w, i) => {
                    const box = windowBox(w)
                    if (box.height <= 0) return null
                    return (
                      <div key={`${w.id}-${i}`} className="wk-window" style={{ top: `${box.top}%`, height: `${box.height}%` }}>
                        <span className="wk-window-label">{w.label}</span>
                      </div>
                    )
                  })}
                  {(columns.placed.get(date) ?? []).map((p) => {
                    const block = columns.byId.get(p.id)
                    if (!block) return null
                    const colour = block.goal ? colours.get(block.goal) : undefined
                    const status = statusLabel(block.status)
                    const away = awayLabel(block)
                    const active = drag && drag.mode !== 'create' && drag.moved && drag.block.id === block.id
                    return (
                      <div
                        key={block.id}
                        role="button"
                        tabIndex={0}
                        className="wk-block"
                        data-block-id={block.id}
                        data-status={block.status}
                        data-selected={selectedId === block.id || undefined}
                        data-dragging={active || undefined}
                        aria-pressed={selectedId === block.id}
                        aria-label={`${block.title}, ${timeRange(block)}${block.taskId ? ', task' : ''}${away ? `, ${away}` : ''}${status ? `, ${status}` : ''}. Enter to edit, Alt and arrow keys to move, Shift Alt and up or down to resize.`}
                        style={{ top: `${p.top}%`, height: `${p.height}%`, '--col': p.col, '--cols': p.cols, '--block-colour': goalVar(colour) } as CSSProperties}
                        onKeyDown={(e) => onBlockKeyDown(e, block)}
                      >
                        <span className="wk-block-title">
                          {block.title}
                          {block.taskId ? <span className="wk-block-tag">Task</span> : null}
                        </span>
                        {away ? <span className="wk-block-away">{away}</span> : null}
                        <span className="wk-block-meta num">
                          {shortRange(p.startMin, p.endMin)}
                          {status ? <span className="wk-block-status" data-status={block.status}>{`, ${status}`}</span> : null}
                        </span>
                        <span className="wk-resize" data-resize aria-hidden="true" />
                      </div>
                    )
                  })}
                  {planGhosts && planGhosts.length > 0 ? <PlanGhosts date={date} blocks={planGhosts} colours={colours} /> : null}
                  {ghost ? (
                    <div
                      className="wk-ghost"
                      aria-hidden="true"
                      style={{
                        top: `${((Math.max(ghost.startMin, GRID_START) - GRID_START) / (GRID_END - GRID_START)) * 100}%`,
                        height: `${((Math.min(ghost.endMin, GRID_END) - Math.max(ghost.startMin, GRID_START)) / (GRID_END - GRID_START)) * 100}%`,
                      }}
                    >
                      <span className="wk-block-meta num">{shortRange(ghost.startMin, ghost.endMin)}</span>
                    </div>
                  ) : null}
                  {taskGhost && taskGhost.date === date ? (
                    <div
                      className="wk-ghost wk-task-ghost"
                      data-state={taskGhost.state}
                      aria-hidden="true"
                      style={{
                        top: `${((Math.max(taskGhost.startMin, GRID_START) - GRID_START) / (GRID_END - GRID_START)) * 100}%`,
                        height: `${((Math.min(taskGhost.endMin, GRID_END) - Math.max(taskGhost.startMin, GRID_START)) / (GRID_END - GRID_START)) * 100}%`,
                      }}
                    >
                      <span className="wk-block-meta num">{shortRange(taskGhost.startMin, taskGhost.endMin)}</span>
                      {taskGhost.label ? <span className="wk-block-away">{taskGhost.label}</span> : null}
                    </div>
                  ) : null}
                  {date === today && nowShown ? (
                    <span className="wk-now" aria-hidden="true" style={{ top: `${((nowMin - GRID_START) / (GRID_END - GRID_START)) * 100}%` }} />
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
