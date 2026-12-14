import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import type { Block, Constraint, Milestone } from '../../shared/types'
import { goalVar } from '../lib/dayLine'
import { dateOf, formatTime, minutesOf } from './dates'
import { createSpan, createSpanAcross, endMinutes, minutesAtOffset, movedTimes, resizedStart, resizedTimes, SNAP, timesOfSpan, type DaySpan, type Times } from './drag'
import { dayNumber, durationLabel, durationSpoken, statusLabel, timeRange, weekdayLabel, weekdayName, formatDayMonth } from './format'
import { dayTotal, hiddenOutside, layoutDay, spanOnDay, windowBox, windowsOnDay, type Grid, type Placement, type Span } from './layout'
import { HoverCard } from './HoverCard'
import { allDayBars, allDayRange, datesLabel, inRange, laneCount, type AllDayBar, type DaySelection } from './allDay'
import { useDaySelect } from './useDaySelect'
import { awayLabel } from './tasks'
import { PlanGhosts } from '../plans/PlanGhosts'
import type { GhostBlock } from '../plans/model'
import type { HourHeight } from './calendarPrefs'
import { boxOf, idsInBox, pickMode, type Box, type PickMode } from './multiSelect'

/** What a right-click landed on. */
export type CtxTarget =
  | { kind: 'block'; block: Block }
  | { kind: 'slot'; date: string; startMin: number }
  | { kind: 'day'; date: string }
  | { kind: 'milestone'; milestone: Milestone }
  | { kind: 'allday'; block: Block }

export interface BlockChange {
  block: Block
  times: Times
}

export interface WeekGridProps {
  /** One date for the day view, up to seven for the week view. */
  dates: string[]
  today: string
  nowMs: number
  /** Concrete blocks (series already expanded) for the visible dates. */
  blocks: Block[]
  /** Goal id -> `goal-N`. */
  colours: ReadonlyMap<string, string>
  /** Goal id -> title, for the hover card. */
  goalNames: ReadonlyMap<string, string>
  constraints: Constraint[]
  milestones: Milestone[]
  /** Hours shown and the px per hour setting. */
  grid: Grid
  density: HourHeight
  /** Block open in the editor. */
  selectedId: string | null
  /** Blocks in the multi-selection. */
  selection: ReadonlySet<string>
  /** Times being typed (editor or quick add), drawn as a draft and scrolled into view. */
  draft: Draft | null
  /** A block just created: scrolled into view. */
  reveal: Times | null
  /** Bumped to scroll the grid to now (the T shortcut). */
  scrollKey: number
  notesOf: (block: Block) => string
  onCreate: (span: DaySpan) => void
  onOpen: (block: Block) => void
  /** A block was moved or resized. */
  onChange: (block: Block, times: Times) => void
  /** Several selected blocks were moved together. */
  onChangeMany: (changes: BlockChange[]) => void
  /** Alt+drag: a copy of `block` at `times`. */
  onCopy: (block: Block, times: Times) => void
  onToggleDone: (block: Block) => void
  onToggleSelect: (block: Block) => void
  /** Ctrl+drag marquee: the blocks it touched, and how to combine them with the selection. */
  onSelectMany: (ids: string[], mode: PickMode) => void
  /** Ctrl+click on a day header: select or deselect that day's blocks. */
  onToggleDay: (date: string) => void
  /** The block last pointed at or focused (null: an empty slot was pressed). */
  onPick: (block: Block | null) => void
  onHoverDay: (date: string | null) => void
  onContext: (e: MouseEvent, target: CtxTarget) => void
  onOpenDay?: (date: string) => void
  onOpenMilestone?: (milestone: Milestone) => void
  /** Days selected by dragging across the headers (for adding a vacation), and a way to change them. */
  daySel: DaySelection | null
  onDaySelect: (next: DaySelection | null) => void
  /** A vacation or all-day bar was clicked. */
  onOpenAllDay: (block: Block) => void
  onDeleteAllDay: (block: Block) => void
  /** Blocks of a plan preview, drawn dashed over the day columns (FR-ORA-33). */
  planGhosts?: readonly GhostBlock[]
  /** Where a task being dragged from the Tasks panel would land (FR-ORA-19). */
  taskGhost?: TaskGhost | null
}

export type Draft = Times & { title?: string }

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
      mode: 'move' | 'copy' | 'resize' | 'resize-start'
      pointerId: number
      startX: number
      startY: number
      moved: boolean
      anchorMin: number
      anchorIndex: number
      /** Blocks that move together (the pressed one first); resizing and copying use only the pressed one. */
      group: Block[]
      items: BlockChange[]
    }

const DRAG_THRESHOLD = 4
const HOVER_DELAY = 400
const FINE_SNAP = 5

function shortRange(startMin: number, endMin: number): string {
  return `${formatTime(startMin)}–${formatTime(endMin === 1440 ? 1440 : endMin)}`
}

/** The block's own times, also on the day where only a part of it is drawn ("22:00–02:00"). */
function clockRange(times: Times): string {
  return `${formatTime(minutesOf(times.start))}–${formatTime(minutesOf(times.end))}`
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

/** The marquee box, with its start corner following the grid's scroll so it keeps covering what was under it. */
function marqueeBox(m: { x0: number; y0: number; x1: number; y1: number; scroll0: number; scroll: number }): Box {
  return boxOf(m.x0, m.y0 - (m.scroll - m.scroll0), m.x1, m.y1)
}

/** Ids of the blocks under the marquee right now. */
function marqueeHits(root: HTMLElement, m: { x0: number; y0: number; x1: number; y1: number; scroll0: number; scroll: number }): string[] {
  const items = Array.from(root.querySelectorAll<HTMLElement>('[data-block-id]')).map((el) => {
    const r = el.getBoundingClientRect()
    return { id: el.dataset['blockId'] ?? '', box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }
  })
  return idsInBox(items, marqueeBox(m))
}

const EDGE = 48
/** Pixels per frame to scroll while the pointer is near the top or bottom edge of the grid (negative: up). */
function edgePullOf(clientY: number, scroller: HTMLElement | null): number {
  if (!scroller) return 0
  const r = scroller.getBoundingClientRect()
  if (clientY < r.top + EDGE) return -Math.ceil(Math.min(1, (r.top + EDGE - clientY) / EDGE) * 18)
  if (clientY > r.bottom - EDGE) return Math.ceil(Math.min(1, (clientY - (r.bottom - EDGE)) / EDGE) * 18)
  return 0
}

const marqueeStyle = (b: Box): CSSProperties => ({ left: b.left, top: b.top, width: b.right - b.left, height: b.bottom - b.top })

interface Ghost {
  startMin: number
  endMin: number
  label: string
}

function ghostLabel(startMin: number, endMin: number): string {
  return `${shortRange(startMin, endMin)} · ${durationLabel(endMin - startMin)}`
}

export function WeekGrid(props: WeekGridProps) {
  const { dates, today, nowMs, blocks, colours, goalNames, constraints, milestones, grid, density, selectedId, selection, draft, reveal, scrollKey, planGhosts, taskGhost } = props
  const { onCreate, onOpen, onChange, onChangeMany, onCopy, onToggleDone, onToggleSelect, onSelectMany, onToggleDay, onPick, onHoverDay, onContext, onOpenDay, onOpenMilestone, notesOf, daySel, onDaySelect, onOpenAllDay, onDeleteAllDay } = props
  const [drag, setDrag] = useState<DragState | null>(null)
  const [marquee, setMarquee] = useState<{ pointerId: number; x0: number; y0: number; x1: number; y1: number; scroll0: number; scroll: number; hits: ReadonlySet<string> } | null>(null)
  const edgePull = useRef(0)
  const [hover, setHover] = useState<{ block: Block; rect: DOMRect } | null>(null)
  const hoverTimer = useRef<number | undefined>(undefined)
  const hoverId = useRef<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dragging = drag !== null
  const range = grid.end - grid.start
  const hours = useMemo(() => Array.from({ length: Math.ceil(range / 60) }, (_, i) => grid.start / 60 + i), [grid.start, range])

  const columns = useMemo(() => {
    const byId = new Map<string, Block>()
    const placed = new Map<string, Placement[]>()
    const outside = new Map<string, { before: Block[]; after: Block[] }>()
    for (const date of dates) {
      const spans: Span[] = []
      for (const block of blocks) {
        const span = spanOnDay(block, date)
        if (span) {
          spans.push(span)
          byId.set(block.id, block)
        }
      }
      placed.set(date, layoutDay(spans, grid))
      const hidden = hiddenOutside(spans, grid)
      outside.set(date, { before: hidden.before.map((s) => byId.get(s.id)).filter((b): b is Block => b !== undefined), after: hidden.after.map((s) => byId.get(s.id)).filter((b): b is Block => b !== undefined) })
    }
    return { byId, placed, outside }
  }, [dates, blocks, grid])

  const bars = useMemo(() => allDayBars(blocks, dates), [blocks, dates])
  const lanes = laneCount(bars)
  const barById = useMemo(() => new Map(bars.map((b) => [b.block.id, b.block])), [bars])
  const select = useDaySelect(daySel, onDaySelect)

  function onTopOver(e: PointerEvent<HTMLDivElement>): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-allday-id]')
    const block = el ? barById.get(el.dataset['alldayId'] ?? '') : undefined
    if (el && block) showHoverSoon(block, el)
    else hideHover()
  }

  // Only a new range, a new grid or "Today" may move the scroll: `dates` is a new array on every render.
  const first = dates[0] ?? ''
  const showsNow = dates.includes(dateOf(nowMs))
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const nowMin = minutesOf(Date.now())
    const target = showsNow ? Math.max(grid.start, nowMin - 90) : Math.max(grid.start, 8 * 60)
    const body = el.firstElementChild
    el.scrollTop = body instanceof HTMLElement ? ((target - grid.start) / range) * body.offsetHeight : 0
    // `showsNow` follows from `first` and the day count; it flipping at midnight must not move a grid in use.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, dates.length, grid.start, range, scrollKey, density])

  // While a marquee is drawn near the top or bottom edge, keep scrolling so the box can reach further blocks.
  const marqueeOn = marquee !== null
  useEffect(() => {
    if (!marqueeOn) return
    let frame = 0
    const tick = (): void => {
      const el = scrollRef.current
      if (el && edgePull.current !== 0) {
        el.scrollTop += edgePull.current
        setMarquee((m) => {
          if (!m) return m
          const next = { ...m, scroll: el.scrollTop }
          return { ...next, hits: new Set(marqueeHits(el, next)) }
        })
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [marqueeOn])

  const shown = draft ?? reveal
  const shownStart = shown?.start
  const shownEnd = shown?.end
  useEffect(() => {
    const el = scrollRef.current
    const body = el?.firstElementChild
    if (!el || !(body instanceof HTMLElement) || shownStart === undefined || shownEnd === undefined) return
    const px = (min: number): number => ((Math.min(Math.max(min, grid.start), grid.end) - grid.start) / range) * body.offsetHeight
    const top = px(minutesOf(shownStart))
    // Past midnight the end belongs to the next column: show down to the bottom of this one.
    const bottom = px(dateOf(Date.parse(shownEnd) - 1000) === dateOf(shownStart) ? endMinutes(shownStart, shownEnd) : grid.end)
    if (top < el.scrollTop) el.scrollTop = top - 8
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = Math.min(top - 8, bottom - el.clientHeight + 24)
  }, [shownStart, shownEnd, grid.start, grid.end, range])

  useEffect(() => {
    if (!dragging) return
    function onKey(e: globalThis.KeyboardEvent): void {
      if (e.key === 'Escape') setDrag(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dragging])

  useEffect(() => () => window.clearTimeout(hoverTimer.current), [])

  function hideHover(): void {
    window.clearTimeout(hoverTimer.current)
    hoverId.current = null
    setHover(null)
  }

  function showHoverSoon(block: Block, el: HTMLElement): void {
    if (hoverId.current === block.id) return
    window.clearTimeout(hoverTimer.current)
    hoverId.current = block.id
    setHover(null)
    hoverTimer.current = window.setTimeout(() => setHover({ block, rect: el.getBoundingClientRect() }), HOVER_DELAY)
  }

  function onPointerOver(e: PointerEvent<HTMLDivElement>): void {
    if (drag) return
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-block-id]')
    const block = el ? columns.byId.get(el.dataset['blockId'] ?? '') : undefined
    // No card over the block already open in the editor: it would cover its neighbours.
    if (el && block && block.id !== selectedId) showHoverSoon(block, el)
    else hideHover()
    const col = (e.target as HTMLElement).closest<HTMLElement>('[data-date]')
    onHoverDay(col?.dataset['date'] ?? null)
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>): void {
    if (e.button !== 0 || drag) return
    hideHover()
    const target = e.target as HTMLElement
    if (target.closest('[data-marker]')) return
    const col = target.closest<HTMLElement>('[data-date]')
    if (!col) return
    const rect = col.getBoundingClientRect()
    const base = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false }
    const blockEl = target.closest<HTMLElement>('[data-block-id]')
    if (blockEl) {
      const block = columns.byId.get(blockEl.dataset['blockId'] ?? '')
      if (!block) return
      onPick(block)
      if (target.closest('[data-tick]')) {
        onToggleDone(block)
        return
      }
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        onToggleSelect(block)
        return
      }
      const edge = target.closest<HTMLElement>('[data-resize]')?.dataset['resize']
      const mode = edge === 'end' ? 'resize' : edge === 'start' ? 'resize-start' : e.altKey ? 'copy' : 'move'
      const group = mode === 'move' && selection.has(block.id) && selection.size > 1 ? [block, ...blocks.filter((b) => b.id !== block.id && selection.has(b.id) && columns.byId.has(b.id))] : [block]
      setDrag({
        ...base,
        mode,
        anchorMin: minutesAtOffset(e.clientY - rect.top, rect.height, grid, 1),
        anchorIndex: dates.indexOf(col.dataset['date'] ?? ''),
        group,
        items: group.map((b) => ({ block: b, times: { start: b.start, end: b.end } })),
      })
    } else if (e.ctrlKey || e.metaKey) {
      setMarquee({ pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, scroll0: scrollRef.current?.scrollTop ?? 0, scroll: scrollRef.current?.scrollTop ?? 0, hits: new Set() })
    } else {
      onPick(null)
      const date = col.dataset['date'] ?? ''
      const anchorMin = minutesAtOffset(e.clientY - rect.top, rect.height, grid, e.shiftKey ? FINE_SNAP : SNAP)
      setDrag({ ...base, mode: 'create', anchorMin, anchorDate: date, span: createSpan(date, anchorMin, anchorMin) })
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>): void {
    if (marquee?.pointerId === e.pointerId) {
      const next = { ...marquee, x1: e.clientX, y1: e.clientY, scroll: scrollRef.current?.scrollTop ?? marquee.scroll }
      edgePull.current = edgePullOf(e.clientY, scrollRef.current)
      return setMarquee({ ...next, hits: new Set(marqueeHits(e.currentTarget, next)) })
    }
    if (!drag || drag.pointerId !== e.pointerId) return
    const moved = drag.moved || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD
    if (!moved) return
    const where = locate(e.currentTarget, e.clientX)
    if (!where) return
    const step = e.shiftKey ? FINE_SNAP : SNAP
    const current = minutesAtOffset(e.clientY - where.top, where.height, grid, step)
    if (drag.mode === 'create') {
      const anchor = Math.round(drag.anchorMin / step) * step
      // Dragging into another column keeps one block going, so 21:00 to 10:00 the next morning is one drag.
      setDrag({ ...drag, moved, span: createSpanAcross({ date: drag.anchorDate, min: anchor }, { date: where.date || drag.anchorDate, min: current }) })
      return
    }
    const main = drag.group[0]
    if (!main) return
    const raw = minutesAtOffset(e.clientY - where.top, where.height, grid, 1)
    if (drag.mode === 'move' || drag.mode === 'copy') {
      const deltaMin = raw - drag.anchorMin
      const days = where.index - drag.anchorIndex
      setDrag({ ...drag, moved, items: drag.group.map((block) => ({ block, times: movedTimes(block.start, block.end, deltaMin, days, step) })) })
    } else {
      const times = drag.mode === 'resize' ? resizedTimes(main.start, main.end, current, step) : resizedStart(main.start, main.end, current, step)
      setDrag({ ...drag, moved, items: [{ block: main, times }] })
    }
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>): void {
    if (marquee?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      setMarquee(null)
      edgePull.current = 0
      const grown = marqueeBox(marquee)
      // A bare Ctrl+click on empty space (no box drawn) keeps the selection, like a click on nothing in Finder.
      if (grown.right - grown.left <= DRAG_THRESHOLD && grown.bottom - grown.top <= DRAG_THRESHOLD) return
      return onSelectMany([...marqueeHits(e.currentTarget, marquee)], pickMode(e, false))
    }
    if (!drag || drag.pointerId !== e.pointerId) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const done = drag
    setDrag(null)
    if (done.mode === 'create') {
      // With blocks selected, a click on empty space just clears the selection instead of starting a new block.
      if (!done.moved && selection.size > 0) return onSelectMany([], 'replace')
      return onCreate(done.span)
    }
    const main = done.items[0]
    if (!main) return
    if (!done.moved) return onOpen(main.block)
    const changed = done.items.filter(({ block, times }) => times.start !== block.start || times.end !== block.end)
    if (changed.length === 0) return
    if (done.mode === 'copy') onCopy(main.block, main.times)
    else if (changed.length > 1) onChangeMany(changed)
    else if (changed[0]) onChange(changed[0].block, changed[0].times)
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

  function onColsContext(e: MouseEvent<HTMLDivElement>): void {
    const target = e.target as HTMLElement
    const blockEl = target.closest<HTMLElement>('[data-block-id]')
    const block = blockEl ? columns.byId.get(blockEl.dataset['blockId'] ?? '') : undefined
    if (block) return onContext(e, { kind: 'block', block })
    const col = target.closest<HTMLElement>('[data-date]')
    if (!col) return
    const rect = col.getBoundingClientRect()
    onContext(e, { kind: 'slot', date: col.dataset['date'] ?? '', startMin: minutesAtOffset(e.clientY - rect.top, rect.height, grid) })
  }

  // A draft equal to the block being edited would only print a second time and title on top of it.
  const edited = selectedId === null ? undefined : columns.byId.get(selectedId)
  const unchanged = draft !== null && edited !== undefined && Date.parse(draft.start) === Date.parse(edited.start) && Date.parse(draft.end) === Date.parse(edited.end)

  function ghostsOn(date: string): Ghost[] {
    const out: Ghost[] = []
    if (drag?.mode === 'create') {
      const part = drag.moved ? spanOnDay({ id: 'new', ...timesOfSpan(drag.span) }, date) : null
      if (part) out.push({ ...part, label: ghostLabel(part.startMin, part.endMin) })
    } else if (drag?.moved) {
      drag.items.forEach(({ block, times }, i) => {
        const span = spanOnDay({ id: block.id, ...times }, date)
        if (span) out.push({ ...span, label: `${i === 0 && drag.mode === 'copy' ? 'Copy of ' : ''}${block.title} · ${ghostLabel(span.startMin, span.endMin)}` })
      })
    } else if (draft && !unchanged) {
      const span = spanOnDay({ id: 'draft', start: draft.start, end: draft.end }, date)
      const title = draft.title ?? edited?.title
      if (span && span.endMin > grid.start && span.startMin < grid.end) out.push({ ...span, label: `${title ? `${title} · ` : ''}${clockRange(draft)}` })
    }
    return out
  }

  const nowMin = minutesOf(nowMs)
  const nowShown = nowMin >= grid.start && nowMin <= grid.end
  const single = dates.length === 1
  const percent = (min: number): number => ((Math.min(Math.max(min, grid.start), grid.end) - grid.start) / range) * 100
  const movingIds = drag && drag.mode !== 'create' && drag.moved && drag.mode !== 'copy' ? new Set(drag.items.map((i) => i.block.id)) : null

  return (
    <div className="wk" data-single={single || undefined} data-density={density} style={{ '--days': dates.length, '--hours': range / 60 } as CSSProperties}>
      <div className="wk-top" {...select} onPointerOver={onTopOver} onPointerLeave={hideHover}>
      <div className="wk-head">
        <span className="wk-gutter-head" aria-hidden="true" />
        {dates.map((date) => {
          const here = milestones.filter((m) => m.date === date)
          const total = dayTotal(blocks, date)
          return (
            <div key={date} className="wk-day" data-day={date} data-today={date === today || undefined} data-selected={(daySel !== null && inRange(date, daySel)) || undefined} onContextMenu={(e) => onContext(e, { kind: 'day', date })}>
              {onOpenDay && !single ? (
                <button type="button" className="wk-day-button" onClick={(e) => (e.ctrlKey || e.metaKey ? onToggleDay(date) : onOpenDay(date))} aria-label={`${weekdayName(date)} ${formatDayMonth(date)}, open day`}>
                  <span className="wk-day-name">{weekdayLabel(date)}</span>
                  <span className="wk-day-num num">{dayNumber(date)}</span>
                  {(columns.placed.get(date) ?? []).filter((p) => selection.has(p.id)).length > 0 ? (
                    <span className="wk-day-picked num" title="Selected blocks on this day">{`${(columns.placed.get(date) ?? []).filter((p) => selection.has(p.id)).length} selected`}</span>
                  ) : null}
                </button>
              ) : (
                <p className="wk-day-button">
                  <span className="wk-day-name">{weekdayName(date)}</span>
                  <span className="wk-day-num num">{dayNumber(date)}</span>
                </p>
              )}
              {total > 0 ? (
                <p className="wk-day-total num" aria-label={`${durationSpoken(total)} planned`}>
                  {durationLabel(total)}
                </p>
              ) : null}
              {here.length > 0 ? (
                <ul className="wk-milestones">
                  {here.map((m) => (
                    <li key={m.id} className="wk-milestone" style={{ '--ms-colour': goalVar(m.goal ? colours.get(m.goal) : undefined) } as CSSProperties}>
                      {onOpenMilestone ? (
                        <button
                          type="button"
                          className="wk-milestone-button"
                          onClick={() => onOpenMilestone(m)}
                          onContextMenu={(e) => {
                            e.stopPropagation()
                            onContext(e, { kind: 'milestone', milestone: m })
                          }}
                        >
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
      {lanes > 0 ? (
        <div className="wk-allday" style={{ '--lanes': lanes } as CSSProperties}>
          <span className="wk-allday-label" aria-hidden="true">
            All day
          </span>
          {dates.map((date, i) => (
            <div
              key={date}
              className="wk-allday-cell"
              data-day={date}
              data-today={date === today || undefined}
              data-selected={(daySel !== null && inRange(date, daySel)) || undefined}
              style={{ gridColumn: i + 2, gridRow: `1 / span ${lanes}` }}
              onContextMenu={(e) => onContext(e, { kind: 'day', date })}
            />
          ))}
          {bars.map((bar) => (
            <AllDayBarButton
              key={bar.block.id}
              bar={bar}
              colour={bar.block.goal ? colours.get(bar.block.goal) : undefined}
              column={{ start: bar.startCol + 2, end: bar.endCol + 3 }}
              onOpen={onOpenAllDay}
              onDelete={onDeleteAllDay}
              onContext={(e) => onContext(e, { kind: 'allday', block: bar.block })}
              onFocusShow={showHoverSoon}
              onBlur={hideHover}
            />
          ))}
        </div>
      ) : null}
      </div>
      <div className="wk-scroll" ref={scrollRef} onScroll={hideHover}>
        <div className="wk-body">
          <div className="wk-gutter" aria-hidden="true">
            {hours.map((h, i) => (
              <span key={h} className="wk-hour-label num" style={{ top: `${(i / hours.length) * 100}%` }}>
                {formatTime(h * 60)}
              </span>
            ))}
          </div>
          <div
            className="wk-cols"
            data-dragging={dragging || undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerOver={onPointerOver}
            onPointerLeave={() => {
              hideHover()
              onHoverDay(null)
            }}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              setDrag(null)
              setMarquee(null)
            }}
            onContextMenu={onColsContext}
          >
            {dates.map((date) => {
              const ghosts = ghostsOn(date)
              const outside = columns.outside.get(date)
              return (
                <div key={date} className="wk-col" data-date={date} data-today={date === today || undefined} role="group" aria-label={`${weekdayName(date)} ${formatDayMonth(date)}`}>
                  {outside && outside.before.length > 0 ? (
                    <MoreMarker edge="top" blocks={outside.before} word="earlier" onOpen={onOpen} />
                  ) : null}
                  {hours.map((h, i) => (
                    <span key={h} className="wk-line" style={{ top: `${(i / hours.length) * 100}%` }} aria-hidden="true" />
                  ))}
                  {windowsOnDay(constraints, date).map((w, i) => {
                    const box = windowBox(w, grid)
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
                    const picked = selectedId === block.id || selection.has(block.id)
                    const hit = marquee?.hits.has(block.id) ?? false
                    const done = block.status === 'done' || block.status === 'auto-done'
                    return (
                      <div
                        key={block.id}
                        role="button"
                        tabIndex={0}
                        className="wk-block"
                        data-block-id={block.id}
                        data-status={block.status}
                        data-selected={picked || undefined}
                        data-hit={hit || undefined}
                        data-dragging={movingIds?.has(block.id) || undefined}
                        data-drafted={(draft !== null && !unchanged && selectedId === block.id) || undefined}
                        aria-pressed={picked}
                        aria-label={`${block.title}, ${timeRange(block)}${block.taskId ? ', task' : ''}${away ? `, ${away}` : ''}${status ? `, ${status}` : ''}. Enter to edit, X to mark ${done ? 'planned' : 'done'}, Alt and arrow keys to move, Shift Alt and up or down to resize.`}
                        style={{ top: `${p.top}%`, height: `${p.height}%`, '--col': p.col, '--cols': p.cols, '--block-colour': goalVar(colour) } as CSSProperties}
                        onKeyDown={(e) => onBlockKeyDown(e, block)}
                        onFocus={(e) => {
                          onPick(block)
                          if (e.currentTarget.matches(':focus-visible')) showHoverSoon(block, e.currentTarget)
                        }}
                        onBlur={hideHover}
                      >
                        {dateOf(block.start) === date ? <span className="wk-resize wk-resize-start" data-resize="start" aria-hidden="true" /> : null}
                        <span className="wk-block-title">
                          {block.title}
                          {block.taskId ? <span className="wk-block-tag">Task</span> : null}
                        </span>
                        {away ? <span className="wk-block-away">{away}</span> : null}
                        <span className="wk-block-meta num">
                          {clockRange(block)}
                          {status ? <span className="wk-block-status" data-status={block.status}>{`, ${status}`}</span> : null}
                        </span>
                        <span className="wk-tick" data-tick data-done={done || undefined} aria-hidden="true">
                          <svg viewBox="0 0 16 16" width="12" height="12" focusable="false">
                            <polyline points="3.5,8.5 6.5,11.5 12.5,4.5" fill="none" stroke="currentColor" strokeWidth="2" />
                          </svg>
                        </span>
                        {dateOf(Math.max(Date.parse(block.end) - 1000, Date.parse(block.start))) === date ? <span className="wk-resize" data-resize="end" aria-hidden="true" /> : null}
                      </div>
                    )
                  })}
                  {planGhosts && planGhosts.length > 0 ? <PlanGhosts date={date} blocks={planGhosts} colours={colours} grid={grid} /> : null}
                  {ghosts.map((ghost, i) => (
                    <div key={i} className="wk-ghost" aria-hidden="true" style={{ top: `${percent(ghost.startMin)}%`, height: `${percent(ghost.endMin) - percent(ghost.startMin)}%` }}>
                      <span className="wk-block-meta num">{ghost.label}</span>
                    </div>
                  ))}
                  {taskGhost && taskGhost.date === date ? (
                    <div
                      className="wk-ghost wk-task-ghost"
                      data-state={taskGhost.state}
                      aria-hidden="true"
                      style={{ top: `${percent(taskGhost.startMin)}%`, height: `${percent(taskGhost.endMin) - percent(taskGhost.startMin)}%` }}
                    >
                      <span className="wk-block-meta num">{shortRange(taskGhost.startMin, taskGhost.endMin)}</span>
                      {taskGhost.label ? <span className="wk-block-away">{taskGhost.label}</span> : null}
                    </div>
                  ) : null}
                  {date === today && nowShown ? <span className="wk-now" aria-hidden="true" style={{ top: `${percent(nowMin)}%` }} /> : null}
                  {outside && outside.after.length > 0 ? <MoreMarker edge="bottom" blocks={outside.after} word="later" onOpen={onOpen} /> : null}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {marquee ? <div className="wk-marquee" aria-hidden="true" style={marqueeStyle(marqueeBox(marquee))} /> : null}
      {hover && !drag ? (
        <HoverCard
          block={hover.block}
          anchor={hover.rect}
          goal={hover.block.goal ? goalNames.get(hover.block.goal) : undefined}
          colour={goalVar(hover.block.goal ? colours.get(hover.block.goal) : undefined)}
          notes={notesOf(hover.block)}
        />
      ) : null}
    </div>
  )
}

/** "1 earlier" / "2 later": blocks outside the shown hours stay reachable. Opens the nearest one. */
function MoreMarker({ edge, blocks, word, onOpen }: { edge: 'top' | 'bottom'; blocks: Block[]; word: string; onOpen: (block: Block) => void }) {
  const target = edge === 'top' ? blocks[blocks.length - 1] : blocks[0]
  if (!target) return null
  return (
    <span className="wk-more" data-edge={edge}>
      <button type="button" className="wk-more-button" data-marker title={blocks.map((b) => `${b.title} ${formatTime(minutesOf(b.start))}`).join(', ')} onClick={() => onOpen(target)}>
        {`${blocks.length} ${word}`}
      </button>
    </span>
  )
}

/** One vacation or all-day entry spanning its days under the day headers. A real button: Enter edits, Delete removes. */
function AllDayBarButton({
  bar,
  colour,
  column,
  onOpen,
  onDelete,
  onContext,
  onFocusShow,
  onBlur,
}: {
  bar: AllDayBar
  colour: string | undefined
  column: { start: number; end: number }
  onOpen: (block: Block) => void
  onDelete: (block: Block) => void
  onContext: (e: MouseEvent) => void
  onFocusShow: (block: Block, el: HTMLElement) => void
  onBlur: () => void
}) {
  const { block } = bar
  const away = awayLabel(block)
  return (
    <button
      type="button"
      className="wk-bar"
      data-bar
      data-allday-id={block.id}
      data-free={block.free === true || undefined}
      data-open-start={bar.openStart || undefined}
      data-open-end={bar.openEnd || undefined}
      aria-label={`${block.title}, ${datesLabel(allDayRange(block))}, ${block.free === true ? 'does not block planning' : 'blocks planning'}${away ? `, ${away}` : ''}. Enter to edit, Delete to remove.`}
      style={{ gridColumn: `${column.start} / ${column.end}`, gridRow: bar.lane + 1, '--block-colour': goalVar(colour) } as CSSProperties}
      onClick={() => onOpen(block)}
      onContextMenu={(e) => {
        e.stopPropagation()
        onContext(e)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          e.stopPropagation()
          onDelete(block)
        }
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) onFocusShow(block, e.currentTarget)
      }}
      onBlur={onBlur}
    >
      <span className="wk-bar-title">{block.title}</span>
    </button>
  )
}
