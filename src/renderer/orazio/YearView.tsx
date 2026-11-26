import { useMemo, type CSSProperties } from 'react'
import type { Goal, Milestone } from '../../shared/types'
import { goalVar } from '../lib/dayLine'
import { formatLongDate, GOAL_TYPE_LABELS, monthShortName } from './format'
import { yearLayout } from './grids'

export interface YearViewProps {
  year: number
  today: string
  goals: Goal[]
  milestones: Milestone[]
  onOpenMonth: (date: string) => void
}

const MARK_LANES = 3

/** Goals as horizontal spans across the months, milestones as labelled marks, and the today line. */
export function YearView({ year, today, goals, milestones, onOpenMonth }: YearViewProps) {
  const layout = useMemo(() => yearLayout(year, goals, milestones, today), [year, goals, milestones, today])
  const goalById = useMemo(() => new Map(goals.map((g) => [g.id, g])), [goals])

  return (
    <div className="yr">
      <div className="yr-plot">
        <ol className="yr-axis">
          {layout.months.map((m) => (
            <li key={m.month} className="yr-month" style={{ left: `${m.left}%` }}>
              <button type="button" className="yr-month-button" onClick={() => onOpenMonth(`${year}-${String(m.month).padStart(2, '0')}-01`)}>
                {monthShortName(m.month)}
              </button>
            </li>
          ))}
        </ol>
        <div className="yr-body">
          {layout.months.map((m) => (
            <span key={m.month} className="yr-rule" style={{ left: `${m.left}%` }} aria-hidden="true" />
          ))}
          {layout.today !== null ? <span className="yr-now" style={{ left: `${layout.today}%` }} role="img" aria-label="Today" /> : null}
          <ul className="yr-goals">
            {layout.spans.map((s) => {
              const goal = goalById.get(s.id)
              return (
                <li key={s.id} className="yr-goal">
                  <p className="yr-goal-title">
                    {s.title}
                    {goal ? <span className="yr-goal-type">{`, ${GOAL_TYPE_LABELS[goal.goalType].toLowerCase()}${goal.targetDate ? `, target ${formatLongDate(goal.targetDate)}` : ''}`}</span> : null}
                  </p>
                  <div className="yr-track">
                    <span
                      className="yr-span"
                      data-open-start={s.openStart || undefined}
                      data-open-end={s.openEnd || undefined}
                      style={{ left: `${s.left}%`, width: `${s.width}%`, '--span-colour': goalVar(s.colour) } as CSSProperties}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
          {layout.marks.length > 0 ? (
            <ul className="yr-marks" style={{ '--lanes': MARK_LANES } as CSSProperties}>
              {layout.marks.map((m, i) => (
                <li
                  key={m.id}
                  className="yr-mark"
                  data-late={m.left > 75 || undefined}
                  style={{ left: `${m.left}%`, '--lane': i % MARK_LANES, '--mark-colour': goalVar(m.goal ? goalById.get(m.goal)?.colour : undefined) } as CSSProperties}
                >
                  <span className="yr-mark-label">
                    {m.title}
                    <span className="yr-mark-date num">{`, ${formatLongDate(m.date)}`}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </div>
  )
}
