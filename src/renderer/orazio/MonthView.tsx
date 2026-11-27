import { useMemo, type CSSProperties, type MouseEvent } from 'react'
import type { Block, Milestone } from '../../shared/types'
import { goalVar } from '../lib/dayLine'
import { dateOf, formatTime, minutesOf } from './dates'
import { dayNumber, formatDayMonth, weekdayLabel, weekdayName } from './format'
import { monthGrid } from './grids'
import type { CtxTarget } from './WeekGrid'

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
}

const SHOWN = 3
const HEADERS = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']

export function MonthView({ date, today, blocks, colours, milestones, onOpenDay, onOpenWeek, onContext }: MonthViewProps) {
  const weeks = useMemo(() => monthGrid(Number(date.slice(0, 4)), Number(date.slice(5, 7))), [date])

  const byDay = useMemo(() => {
    const map = new Map<string, Block[]>()
    const sorted = [...blocks].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    for (const block of sorted) {
      const day = dateOf(block.start)
      map.set(day, [...(map.get(day) ?? []), block])
    }
    return map
  }, [blocks])

  return (
    <table className="mo">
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
        {weeks.map((week) => (
          <tr key={week.days[0]?.date}>
            <th scope="row" className="mo-week">
              <button type="button" className="mo-week-button num" onClick={() => onOpenWeek(week.days[0]?.date ?? date)} aria-label={`Open week ${week.week}`}>
                {week.week}
              </button>
            </th>
            {week.days.map((day) => {
              const items = byDay.get(day.date) ?? []
              const marks = milestones.filter((m) => m.date === day.date)
              const extra = items.length - SHOWN
              return (
                <td key={day.date} className="mo-cell" data-outside={!day.inMonth || undefined} data-today={day.date === today || undefined}>
                  <button
                    type="button"
                    className="mo-button"
                    onClick={() => onOpenDay(day.date)}
                    onContextMenu={(e) => onContext?.(e, { kind: 'day', date: day.date })}
                    aria-label={`${weekdayName(day.date)} ${formatDayMonth(day.date)}, ${items.length} blocks`}
                  >
                    <span className="mo-num num">{dayNumber(day.date)}</span>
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
                    {extra > 0 ? <span className="mo-more">{`${extra} more`}</span> : null}
                  </button>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
