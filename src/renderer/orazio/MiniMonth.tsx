import { useMemo, useState } from 'react'
import { concreteBlocks } from '../../shared/rituals'
import type { Block } from '../../shared/types'
import { addMonths, dateOf } from './dates'
import { formatDayMonth, monthName, weekdayLabel, weekdayName } from './format'
import { miniMonth } from './grids'

const COLLAPSE_KEY = 'orazio.miniMonth.collapsed'
const HEADERS = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

function writeCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0')
  } catch {
    // Storage can be blocked; the choice just does not persist.
  }
}

export interface MiniMonthProps {
  /** A date in the range the calendar shows; the mini month follows it. */
  date: string
  today: string
  /** The range the calendar shows now, highlighted; null when it is not a day range (year view). */
  range: { from: string; to: string } | null
  /** Every block (series included), for the dots. */
  blocks: Block[]
  onPick: (date: string) => void
}

/** Small month at the top of the side panel: jump to a day, see which days have blocks. */
export function MiniMonth({ date, today, range, blocks, onPick }: MiniMonthProps) {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [shown, setShown] = useState(`${date.slice(0, 7)}-01`)
  const month = shown.slice(0, 7)

  const [followed, setFollowed] = useState(date.slice(0, 7))
  if (followed !== date.slice(0, 7)) {
    setFollowed(date.slice(0, 7))
    setShown(`${date.slice(0, 7)}-01`)
  }

  const weeks = useMemo(() => {
    const first = miniMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)), today, range, new Set())
    const from = first[0]?.[0]?.date ?? shown
    const to = first[first.length - 1]?.[6]?.date ?? shown
    const days = new Set(concreteBlocks(blocks, from, to).map((b) => dateOf(b.start)))
    return miniMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)), today, range, days)
  }, [month, shown, today, range, blocks])

  function toggle(): void {
    setCollapsed((c) => {
      writeCollapsed(!c)
      return !c
    })
  }

  return (
    <section className="mm" aria-label="Mini month">
      <div className="mm-head">
        <button type="button" className="mm-title" aria-expanded={!collapsed} onClick={toggle}>
          <span>{`${monthName(shown)} ${shown.slice(0, 4)}`}</span>
          <span className="mm-state">{collapsed ? 'Show' : 'Hide'}</span>
        </button>
        {collapsed ? null : (
          <div className="mm-nav">
            <button type="button" className="mm-step" aria-label="Previous month" onClick={() => setShown(addMonths(shown, -1))}>
              ‹
            </button>
            <button type="button" className="mm-step" aria-label="Next month" onClick={() => setShown(addMonths(shown, 1))}>
              ›
            </button>
          </div>
        )}
      </div>
      {collapsed ? null : (
        <table className="mm-grid">
          <caption className="visually-hidden">{`${monthName(shown)} ${shown.slice(0, 4)}`}</caption>
          <thead>
            <tr>
              {HEADERS.map((d) => (
                <th key={d} scope="col" abbr={weekdayName(d)}>
                  {weekdayLabel(d).slice(0, 2)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]?.date}>
                {week.map((day) => (
                  <td key={day.date} data-outside={!day.inMonth || undefined} data-range={day.inRange || undefined}>
                    <button
                      type="button"
                      className="mm-day num"
                      data-today={day.today || undefined}
                      data-dot={day.hasBlocks || undefined}
                      aria-current={day.today ? 'date' : undefined}
                      aria-label={`${weekdayName(day.date)} ${formatDayMonth(day.date)}${day.hasBlocks ? ', has blocks' : ''}`}
                      onClick={() => onPick(day.date)}
                    >
                      {Number(day.date.slice(8, 10))}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
