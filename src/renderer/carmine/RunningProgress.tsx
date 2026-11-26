import { useMemo } from 'react'
import { bestEfforts, formatPace, paceByKind, weeklyDistance } from '../../shared/carmine'
import { navigate } from '../app/useRoute'
import { useEntities } from '../lib/useEntities'
import { EmptyState, ErrorState, Skeleton } from '../ui'
import { BarChart, LineChart, type LineSeries } from './Charts'
import { fillWeeks, shortDate, weekLabel } from './chartMath'
import { formatDuration, KIND_LABEL, workoutHash, type SplitKind } from './model'
import { EFFORT_ROWS, goalTarget } from './progress'

const WEEKS_SHOWN = 16

const KIND_COLOUR: Record<SplitKind, string> = {
  steady: 'var(--goal-5)',
  work: 'var(--goal-1)',
  recovery: 'var(--goal-4)',
  warmup: 'var(--goal-2)',
  cooldown: 'var(--goal-6)',
}

const kmFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

/** `m:ss` for an axis in seconds per km. */
function paceAxis(sec: number): string {
  return formatPace(sec).replace(' /km', '')
}

function isKind(key: string): key is SplitKind {
  return key in KIND_COLOUR
}

export function RunningProgress() {
  const workouts = useEntities('workout')
  const goals = useEntities('goal')
  const history = useMemo(() => workouts.items.map((f) => f.frontmatter), [workouts.items])
  const hasRuns = history.some((w) => w.sport === 'running' && w.splits.length > 0)

  const weeks = useMemo(
    () => fillWeeks(weeklyDistance(history), (w) => ({ ...w, distanceKm: 0 }), WEEKS_SHOWN),
    [history],
  )
  const pace = useMemo(() => paceByKind(history), [history])
  const efforts = useMemo(() => bestEfforts(history), [history])
  const target = useMemo(() => goalTarget(goals.items.map((g) => g.frontmatter), efforts), [goals.items, efforts])

  const series: LineSeries[] = Object.entries(pace)
    .filter(([kind]) => isKind(kind))
    .map(([kind, points]) => ({
      name: isKind(kind) ? KIND_LABEL[kind] : kind,
      colour: isKind(kind) ? KIND_COLOUR[kind] : 'var(--color-ink-2)',
      points: points.map((p) => ({ x: Date.parse(p.date), label: shortDate(p.date), y: p.paceSecPerKm })),
    }))

  return (
    <section className="carmine-section" aria-labelledby="running-title">
      <header className="carmine-head">
        <h1 id="running-title">Running progress</h1>
      </header>

      {workouts.state === 'loading' ? (
        <div className="carmine-skeleton" aria-busy="true">
          <Skeleton height="14rem" />
          <Skeleton height="14rem" />
        </div>
      ) : workouts.state === 'error' ? (
        <ErrorState title="Progress could not be loaded." detail={workouts.error} onRetry={workouts.reload} />
      ) : !hasRuns ? (
        <EmptyState title="No runs logged yet." actionLabel="Log run" onAction={() => navigate('carmine/new/running')} />
      ) : (
        <>
          <div className="charts">
            <BarChart
              title="Weekly distance"
              summary={`Kilometres run per ISO week, last ${WEEKS_SHOWN} weeks at most.`}
              xTitle="ISO week"
              yTitle="Distance (km)"
              formatY={(v) => kmFmt.format(v)}
              bars={weeks.map((w) => ({ label: weekLabel(w), value: w.distanceKm }))}
            />
            <LineChart
              title="Pace by split kind"
              summary="Distance-weighted pace per run and kind. Lower is faster."
              xTitle="Run date"
              yTitle="Pace (min:sec per km)"
              formatY={paceAxis}
              series={series}
            />
          </div>

          <section className="carmine-block" aria-labelledby="efforts-title">
            <h2 id="efforts-title">Best efforts</h2>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Distance</th>
                  <th scope="col">Time</th>
                  <th scope="col">Pace</th>
                  <th scope="col">Date</th>
                  <th scope="col">Workout</th>
                </tr>
              </thead>
              <tbody>
                {EFFORT_ROWS.map(({ distanceKm, label }) => {
                  const effort = efforts[distanceKm]
                  return (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td className="num">{effort ? formatDuration(effort.durationSec) : 'Not yet'}</td>
                      <td className="num">{effort ? formatPace(effort.durationSec / distanceKm) : ''}</td>
                      <td className="num">{effort ? shortDate(effort.date) : ''}</td>
                      <td>{effort ? <a href={workoutHash(effort.workoutId)}>Open workout</a> : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {target ? (
              <p className="target num">
                Goal: {target.title}. Target {formatDuration(target.targetSec)}
                {target.bestSec === null
                  ? ', no logged effort at this distance yet.'
                  : `, best so far ${formatDuration(target.bestSec)} (${
                      target.bestSec <= target.targetSec
                        ? 'target reached'
                        : `${formatDuration(target.bestSec - target.targetSec)} to go`
                    }).`}
              </p>
            ) : null}
          </section>
        </>
      )}
    </section>
  )
}
