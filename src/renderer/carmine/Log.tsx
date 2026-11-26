import { useEffect, useMemo, useState } from 'react'
import { formatPace, paceSecPerKm } from '../../shared/carmine'
import type { Workout } from '../../shared/types'
import { navigate } from '../app/useRoute'
import { useEntities } from '../lib/useEntities'
import { Button, EmptyState, ErrorState, Segmented, Skeleton } from '../ui'
import { shortDate } from './chartMath'
import { formatDuration, KIND_LABEL, SPORT_LABEL, workoutHash, workoutSummary } from './model'

type SportFilter = 'all' | Workout['sport']

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'lifting', label: 'Lifting' },
  { value: 'running', label: 'Running' },
  { value: 'other', label: 'Other' },
] as const

const viennaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })

function dateOf(w: Workout): string {
  return shortDate(viennaDay.format(new Date(w.start)))
}

function Detail({ w }: { w: Workout }) {
  if (w.sport === 'running') {
    return (
      <table className="table">
        <caption className="visually-hidden">Splits of {w.title}</caption>
        <thead>
          <tr>
            <th scope="col">Split</th>
            <th scope="col">Kind</th>
            <th scope="col">Distance (km)</th>
            <th scope="col">Time</th>
            <th scope="col">Pace</th>
            <th scope="col">Avg HR (bpm)</th>
          </tr>
        </thead>
        <tbody>
          {w.splits.map((s, i) => (
            <tr key={i}>
              <td className="num">{i + 1}</td>
              <td>{KIND_LABEL[s.kind ?? 'steady']}</td>
              <td className="num">{s.distanceKm}</td>
              <td className="num">{formatDuration(s.durationSec)}</td>
              <td className="num">{formatPace(paceSecPerKm(s))}</td>
              <td className="num">{s.avgHeartRate ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  if (w.sport === 'lifting') {
    return (
      <table className="table">
        <caption className="visually-hidden">Sets of {w.title}</caption>
        <thead>
          <tr>
            <th scope="col">Exercise</th>
            <th scope="col">Reps</th>
            <th scope="col">Weight (kg)</th>
            <th scope="col">RPE</th>
            <th scope="col">Warm-up</th>
          </tr>
        </thead>
        <tbody>
          {w.sets.map((s, i) => (
            <tr key={i}>
              <td>{s.exercise}</td>
              <td className="num">{s.reps}</td>
              <td className="num">{s.weightKg}</td>
              <td className="num">{s.rpe ?? ''}</td>
              <td>{s.warmup === true ? 'Yes' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  return <p className="screen-sub">No details were logged for this workout.</p>
}

function WorkoutRow({ w, isOpen, onToggle }: { w: Workout; isOpen: boolean; onToggle: () => void }) {
  return (
    <>
      <tr id={`workout-${w.id}`} data-open={isOpen || undefined}>
        <td className="num">{dateOf(w)}</td>
        <th scope="row" className="log-title">
          <button type="button" className="row-toggle" aria-expanded={isOpen} aria-controls={`detail-${w.id}`} onClick={onToggle}>
            {w.title}
          </button>
        </th>
        <td>{SPORT_LABEL[w.sport]}</td>
        <td className="num">{workoutSummary(w)}</td>
      </tr>
      {isOpen ? (
        <tr className="detail-row">
          <td colSpan={4} id={`detail-${w.id}`}>
            <Detail w={w} />
            <p className="screen-sub">
              <a href={workoutHash(w.id)}>Link to this workout</a>
            </p>
          </td>
        </tr>
      ) : null}
    </>
  )
}

export function Log({ openId }: { openId: string | undefined }) {
  const workouts = useEntities('workout')
  const [filter, setFilter] = useState<SportFilter>('all')
  const [open, setOpen] = useState<string | null>(openId ?? null)

  useEffect(() => {
    if (openId === undefined || workouts.state !== 'full') return
    document.getElementById(`workout-${openId}`)?.scrollIntoView({ block: 'center' })
  }, [openId, workouts.state])

  const rows = useMemo(
    () =>
      workouts.items
        .map((f) => f.frontmatter)
        .filter((w) => filter === 'all' || w.sport === filter)
        .sort((a, b) => Date.parse(b.start) - Date.parse(a.start)),
    [workouts.items, filter],
  )

  return (
    <section className="carmine-section" aria-labelledby="log-title">
      <header className="carmine-head">
        <h1 id="log-title">Workout log</h1>
        <div className="carmine-actions">
          <Button variant="secondary" onClick={() => navigate('carmine/new/running')}>
            Log run
          </Button>
          <Button variant="primary" onClick={() => navigate('carmine/new/lifting')}>
            Log workout
          </Button>
        </div>
      </header>

      {workouts.state === 'loading' ? (
        <div className="carmine-skeleton" aria-busy="true">
          <Skeleton height="2.5rem" />
          <Skeleton height="2.5rem" />
          <Skeleton height="2.5rem" />
        </div>
      ) : workouts.state === 'error' ? (
        <ErrorState title="The workout log could not be loaded." detail={workouts.error} onRetry={workouts.reload} />
      ) : workouts.state === 'empty' ? (
        <EmptyState title="No workouts yet." actionLabel="Log workout" onAction={() => navigate('carmine/new/lifting')} />
      ) : (
        <>
          <Segmented label="Sport" options={FILTERS} value={filter} onChange={setFilter} />
          {rows.length === 0 ? (
            <p className="screen-sub">Nothing logged for this sport yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="table log-table">
                <caption className="visually-hidden">Workouts, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Title</th>
                    <th scope="col">Sport</th>
                    <th scope="col">Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((w) => (
                    <WorkoutRow key={w.id} w={w} isOpen={open === w.id} onToggle={() => setOpen(open === w.id ? null : w.id)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}
