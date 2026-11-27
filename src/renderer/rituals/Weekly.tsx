import { useCallback, useState, type CSSProperties } from 'react'
import { navigate } from '../app/useRoute'
import { wallClock } from '../lib/clock'
import { goalVar } from '../lib/dayLine'
import { WeeklyPlans } from '../plans'
import { useNow } from '../lib/useNow'
import { Button, ErrorState, Skeleton } from '../ui'
import { figure, ratio, shiftDate, weekStartOf } from './format'
import { useAsync } from './useAsync'

function Figure({ label, minutes }: { label: string; minutes: number }) {
  return (
    <p className="rt-figure">
      <span className="rt-figure-label">{label}</span>
      <span className="rt-figure-value num">
        {figure(minutes)}
        <span className="rt-figure-unit"> h</span>
      </span>
    </p>
  )
}

/** FR-AL-20..23: the week as a highlight, not a table. */
export function Weekly() {
  const now = useNow(60_000)
  const [offset, setOffset] = useState(0)
  const weekStart = shiftDate(weekStartOf(wallClock(now).date), offset * 7)
  const load = useCallback(() => window.aos.invoke('rituals:weekly', { weekStart }), [weekStart])
  const week = useAsync(load)
  const data = week.data

  if (week.state === 'loading') {
    return (
      <div className="rt-body">
        <Skeleton height="8rem" />
        <Skeleton height="10rem" />
      </div>
    )
  }
  if (week.state === 'error' || !data) return <ErrorState title="The week did not load." detail={week.error} onRetry={week.reload} />

  const widest = Math.max(1, ...data.goals.map((g) => g.plannedMinutes))
  return (
    <div className="rt-body">
      <p className="screen-sub num">
        {data.weekStart} to {data.weekEnd}
      </p>
      <section className="rt-hero" aria-label="Consistency">
        <p className="rt-hero-line num">
          Kept it up <span className="rt-hero-count">{data.consistency.kept}</span> of {data.consistency.windowDays} days
        </p>
        <div className="rt-figures">
          <Figure label="Planned" minutes={data.totalPlannedMinutes} />
          <Figure label="Done" minutes={data.totalDoneMinutes} />
        </div>
      </section>

      <section className="rt-section" aria-labelledby="rt-goals">
        <h2 id="rt-goals">Per goal</h2>
        {data.goals.length === 0 ? (
          <div className="state state-empty">
            <p className="state-text">Nothing was planned this week.</p>
            <Button variant="secondary" onClick={() => navigate('orazio')}>
              Plan in Orazio
            </Button>
          </div>
        ) : (
          <ul className="rt-bars">
            {data.goals.map((g) => (
              <li
                key={g.goalId ?? 'none'}
                className="rt-bar"
                style={
                  {
                    '--bar-colour': goalVar(g.colour ?? undefined),
                    '--planned': ratio(g.plannedMinutes, widest),
                    '--done': ratio(g.doneMinutes, widest),
                  } as CSSProperties
                }
              >
                <span className="rt-bar-title">{g.title}</span>
                <span className="rt-bar-figures num">
                  {figure(g.doneMinutes)} of {figure(g.plannedMinutes)} h
                </span>
                <span className="rt-bar-track" role="img" aria-label={`${g.title}: ${figure(g.doneMinutes)} of ${figure(g.plannedMinutes)} hours done`}>
                  <span className="rt-bar-planned" />
                  <span className="rt-bar-done" />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.slipped.length > 0 ? (
        <section className="rt-section" aria-labelledby="rt-slipped">
          <h2 id="rt-slipped">What kept slipping</h2>
          <ul className="rt-rows">
            {data.slipped.map((s) => (
              <li key={s.title} className="rt-row">
                <span className="rt-row-title">{s.title}</span>
                <span className="rt-row-meta num">{s.missed} times</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.milestones.length > 0 ? (
        <section className="rt-section" aria-labelledby="rt-near">
          <h2 id="rt-near">Coming up</h2>
          <ul className="rt-rows">
            {data.milestones.map((m) => (
              <li key={`${m.date}${m.title}`} className="rt-row">
                <span className="rt-row-title">{m.title}</span>
                <span className="rt-row-meta num">{m.date}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <WeeklyPlans weekStart={data.weekStart} />

      <div className="rt-actions">
        <Button variant="quiet" onClick={() => setOffset((n) => n - 1)}>
          Earlier week
        </Button>
        {offset < 0 ? (
          <Button variant="quiet" onClick={() => setOffset((n) => n + 1)}>
            Later week
          </Button>
        ) : null}
      </div>
    </div>
  )
}
