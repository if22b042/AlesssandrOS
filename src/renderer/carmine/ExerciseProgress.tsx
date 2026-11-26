import { useId, useMemo } from 'react'
import { exercises as knownExercises, liftSummary, weeklyVolume } from '../../shared/carmine'
import { navigate } from '../app/useRoute'
import { useEntities } from '../lib/useEntities'
import { EmptyState, ErrorState, Skeleton } from '../ui'
import { BarChart, LineChart } from './Charts'
import { fillWeeks, shortDate, weekLabel } from './chartMath'
import { exerciseHash } from './model'
import { maxPerDay } from './progress'

const kgFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const kg = (value: number): string => kgFmt.format(value)

/** Weeks shown in the volume chart; older weeks stay in the data. */
const WEEKS_SHOWN = 16

export function ExerciseProgress({ exercise }: { exercise: string }) {
  const workouts = useEntities('workout')
  const pickerId = useId()
  const history = useMemo(() => workouts.items.map((f) => f.frontmatter), [workouts.items])
  const names = useMemo(() => knownExercises(history), [history])
  const selected = names.find((n) => n.toLowerCase() === exercise.trim().toLowerCase()) ?? names[0]

  const summary = useMemo(() => (selected === undefined ? null : liftSummary(history, selected)), [history, selected])
  const sessions = useMemo(() => maxPerDay(summary?.sessions ?? [], (s) => s.est1rm), [summary])
  const weeks = useMemo(
    () =>
      selected === undefined
        ? []
        : fillWeeks(weeklyVolume(history, selected), (w) => ({ ...w, volumeKg: 0, sets: 0 }), WEEKS_SHOWN),
    [history, selected],
  )

  return (
    <section className="carmine-section" aria-labelledby="exercise-title">
      <header className="carmine-head">
        <h1 id="exercise-title">{selected ?? 'Lifting progress'}</h1>
        {names.length > 0 ? (
          <div className="field">
            <label htmlFor={pickerId} className="field-label">
              Exercise
            </label>
            <select
              id={pickerId}
              className="field-input"
              value={selected}
              onChange={(e) => {
                window.location.hash = exerciseHash(e.target.value)
              }}
            >
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </header>

      {workouts.state === 'loading' ? (
        <div className="carmine-skeleton" aria-busy="true">
          <Skeleton width="14rem" height="5rem" />
          <Skeleton height="14rem" />
        </div>
      ) : workouts.state === 'error' ? (
        <ErrorState title="Progress could not be loaded." detail={workouts.error} onRetry={workouts.reload} />
      ) : summary === null || selected === undefined ? (
        <EmptyState title="No lifting sets logged yet." actionLabel="Log workout" onAction={() => navigate('carmine/new/lifting')} />
      ) : (
        <>
          <div className="figures">
            <div className="figure-block">
              <p className="figure-label">Best estimated 1RM</p>
              <p className="figure-big num">
                {summary.best1rm ? kg(summary.best1rm.value) : '0'}
                <span className="figure-unit"> kg</span>
              </p>
              {summary.best1rm ? <p className="screen-sub">{shortDate(summary.best1rm.date)}, Epley estimate</p> : null}
            </div>
            <div className="figure-block">
              <p className="figure-label">Best set</p>
              <p className="figure-mid num">
                {summary.bestSet ? `${summary.bestSet.reps} × ${kg(summary.bestSet.weightKg)}` : '0'}
                <span className="figure-unit"> kg</span>
              </p>
              {summary.bestSet ? <p className="screen-sub">{shortDate(summary.bestSet.date)}, heaviest weight, then reps</p> : null}
            </div>
          </div>

          <div className="charts">
            <LineChart
              title="Estimated 1RM per session"
              summary={
                sessions.length > 1
                  ? `From ${kg(sessions[0]?.est1rm ?? 0)} kg on ${shortDate(sessions[0]?.date ?? '')} to ${kg(sessions[sessions.length - 1]?.est1rm ?? 0)} kg on ${shortDate(sessions[sessions.length - 1]?.date ?? '')}.`
                  : `One session so far: ${kg(sessions[0]?.est1rm ?? 0)} kg.`
              }
              xTitle="Session date"
              yTitle="Estimated 1RM (kg)"
              formatY={kg}
              series={[
                {
                  name: selected,
                  colour: 'var(--color-ink-2)',
                  points: sessions.map((s) => ({ x: Date.parse(s.date), label: shortDate(s.date), y: s.est1rm })),
                },
              ]}
            />
            <BarChart
              title="Weekly volume"
              summary={`Sets times reps times kg per ISO week, warm-ups left out, last ${WEEKS_SHOWN} weeks at most.`}
              xTitle="ISO week"
              yTitle="Volume (kg)"
              formatY={(v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v)}
              bars={weeks.map((w) => ({ label: weekLabel(w), value: w.volumeKg }))}
            />
          </div>
        </>
      )}
    </section>
  )
}
