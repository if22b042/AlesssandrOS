import { useMemo, type CSSProperties, type MouseEvent } from 'react'
import type { Block, Milestone } from '../../shared/types'
import { goalVar } from '../lib/dayLine'
import { allDayBars, allDayRange, inRange, laneCount, rangeLabel, type AllDayBar, type DaySelection } from './allDay'
import { dateOf, formatTime, minutesOf } from './dates'
import { dayNumber, formatDayMonth, weekdayLabel, weekdayName } from './format'
import { monthGrid } from './grids'
import type { CtxTarget } from './WeekGrid'
import { useDaySelect } from './useDaySelect'
import { weekRange } from './multiSelect'

export interface MonthViewProps {
  /** Any date inside the month. */
  date: string
  today: string
  /** Concrete blocks covering the whole grid. */
  blocks: Block[]
  colours: ReadonlyMap<string, string>
  milestones: Milestone[]
  onOpenDay: (date: string) => void
  onOpenWeek: (date: string) => void
  /** Right-click on a day or on one of its blocks. */
  onContext?: (e: MouseEvent, target: CtxTarget) => void
  /** Days selected by dragging across the cells (or Shift+click), and a way to change them. */
  daySel: DaySelection | null
  onDaySelect: (next: DaySelection | null) => void
  onOpenAllDay: (block: Block) => void
  /** Ctrl+click a cell: select or deselect that day's blocks. */
  onToggleDay: (date: string) => void
  /** Ids of the selected blocks, counted on each cell. */
  selection: ReadonlySet<string>
}

const SHOWN = 3
const HEADERS = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']

export function MonthView({ date, today, blocks, colours, milestones, onOpenDay, onOpenWeek, onContext, daySel, onDaySelect, onOpenAllDay, onToggleDay, selection }: MonthViewProps) {
  const select = useDaySelect(daySel, onDaySelect)
  const weeks = useMemo(() => monthGrid(Number(date.slice(0, 4)), Number(date.slice(5, 7))), [date])

  const byDay = useMemo(() => {
    const map = new Map<string, Block[]>()
    const sorted = [...blocks].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    for (const block of sorted) {
      if (block.allDay === true) continue
      const day = dateOf(block.start)
      map.set(day, [...(map.get(day) ?? []), block])
    }
    return map
  }, [blocks])

  return (
    <table className="mo" {...select}>
      <caption className="visually-hidden">Month view, one row per week</caption>
      <thead>
        <tr>
          <th scope="col" className="mo-week-head">
            Week
          </th>
          {HEADERS.map((d) => (
            <th key={d} scope="col" className="mo-head">
              {weekdayLabel(d)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => {
          const bars = allDayBars(blocks, week.days.map((d) => d.date))
          const lanes = laneCount(bars)
          return (
          <tr key={week.days[0]?.date}>
            <th scope="row" className="mo-week">
              <button type="button" className="mo-week-button num" onClick={(e) => {
                  const range = weekRange(week.days.map((d) => d.date))
                  if ((e.shiftKey || e.ctrlKey || e.metaKey) && range) onDaySelect({ ...range, anchor: range.from })
                  else onOpenWeek(week.days[0]?.date ?? date)
                }} aria-label={`Open week ${week.week}`}>
                {week.week}
              </button>
            </th>
            {week.days.map((day, col) => {
              const items = byDay.get(day.date) ?? []
              const marks = milestones.filter((m) => m.date === day.date)
              const extra = items.length - SHOWN
              const picked = items.filter((b) => selection.has(b.id)).length
              return (
                <td
                  key={day.date}
                  className="mo-cell"
                  data-day={day.date}
                  data-outside={!day.inMonth || undefined}
                  data-today={day.date === today || undefined}
                  data-selected={(daySel !== null && inRange(day.date, daySel)) || undefined}
                  style={{ '--lanes': lanes } as CSSProperties}
                >
                  <button
                    type="button"
                    className="mo-button"
                    onClick={(e) => (e.ctrlKey || e.metaKey ? onToggleDay(day.date) : onOpenDay(day.date))}
                    onContextMenu={(e) => onContext?.(e, { kind: 'day', date: day.date })}
                    aria-label={`${weekdayName(day.date)} ${formatDayMonth(day.date)}, ${items.length} blocks`}
                  >
                    <span className="mo-num num">{dayNumber(day.date)}</span>
                    {lanes > 0 ? <span className="mo-allday-space" aria-hidden="true" /> : null}
                    {marks.map((m) => (
                      <span key={m.id} className="mo-item mo-milestone" style={{ '--block-colour': goalVar(m.goal ? colours.get(m.goal) : undefined) } as CSSProperties}>
                        {m.title}
                      </span>
                    ))}
                    {items.slice(0, SHOWN).map((b) => (
                      <span
                        key={b.id}
                        className="mo-item"
                        data-status={b.status}
                        onContextMenu={(e) => onContext?.(e, { kind: 'block', block: b })}
                        style={{ '--block-colour': goalVar(b.goal ? colours.get(b.goal) : undefined) } as CSSProperties}
                      >
                        <span className="num mo-time">{formatTime(minutesOf(b.start))}</span> {b.title}
                      </span>
                    ))}
                    {picked > 0 ? <span className="mo-more num">{`${picked} selected`}</span> : null}
                    {extra > 0 ? <span className="mo-more">{`${extra} more`}</span> : null}
                  </button>
                  {lanes > 0 ? <MonthBars bars={bars} col={col} colours={colours} onOpen={onOpenAllDay} onContext={(e, block) => onContext?.(e, { kind: 'allday', block })} /> : null}
                </td>
              )
            })}
          </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/**
 * The all-day bars that start in one cell: one real button per entry, as wide as the days it covers in this week row
 * (it began earlier: from the first cell), square where it continues beyond the row. Stacked in lanes under the date.
 */
function MonthBars({ bars, col, colours, onOpen, onContext }: { bars: AllDayBar[]; col: number; colours: ReadonlyMap<string, string>; onOpen: (block: Block) => void; onContext: (e: MouseEvent, block: Block) => void }) {
  const here = bars.filter((b) => b.startCol === col)
  return (
    <span className="mo-bars">
      {here.map((bar) => {
        const { block } = bar
        const span = bar.endCol - bar.startCol + 1
        return (
          <button
            key={block.id}
            type="button"
            className="mo-bar"
            data-bar
            data-free={block.free === true || undefined}
            data-open-start={bar.openStart || undefined}
            data-open-end={bar.openEnd || undefined}
            title={`${block.title}, ${rangeLabel(allDayRange(block))}, ${block.free === true ? 'does not block planning' : 'blocks planning'}`}
            aria-label={`${block.title}, ${block.free === true ? 'does not block planning' : 'blocks planning'}. Enter to edit.`}
            style={{ width: `calc(${span} * 100% + ${span - 1} * var(--rule-hair))`, top: `calc(var(--mo-bars-top) + ${bar.lane} * var(--allday-h))`, '--block-colour': goalVar(block.goal ? colours.get(block.goal) : undefined) } as CSSProperties}
            onClick={() => onOpen(block)}
            onContextMenu={(e) => {
              e.stopPropagation()
              onContext(e, block)
            }}
          >
            {block.title}
          </button>
        )
      })}
    </span>
  )
}
