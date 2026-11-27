import { formatDuration } from '../../shared/plans'
import { ErrorState, Skeleton } from '../ui'
import { usePrediction } from './hooks'
import { chartGeometry, dayLabel, gapToTarget } from './model'
import './plans.css'

const W = 480
const H = 140

export interface PredictionProps {
  goalId: string
  distanceKm?: number
  targetSeconds?: number
}

/** Predicted race time (FR-ORA-35) as a figure and a weekly line against the target. Riegel from the last 8 weeks of runs. */
export function Prediction({ goalId, distanceKm, targetSeconds }: PredictionProps) {
  const load = usePrediction(goalId, distanceKm, targetSeconds)
  if (load.state === 'loading') return <Skeleton height="9rem" />
  if (load.state === 'error' || !load.data) return <ErrorState title="The prediction did not load." detail={load.error} onRetry={load.reload} />
  const p = load.data
  const chart = chartGeometry(p.series, p.targetSeconds, W, H)
  const gap = gapToTarget(p.seconds, p.targetSeconds)

  if (p.seconds === null) return <p className="pl-hint">{p.note ?? 'No prediction yet.'}</p>

  return (
    <figure className="pl-prediction">
      <figcaption className="pl-prediction-head">
        <span className="pl-figure num">{formatDuration(p.seconds)}</span>
        <span className="pl-hint">
          {p.distanceKm !== null ? `Predicted for ${Math.round(p.distanceKm * 10) / 10} km` : 'Predicted'}
          {p.basis ? `, from ${p.basis.distanceKm} km in ${formatDuration(p.basis.durationSec)} on ${dayLabel(p.basis.date)}` : ''}
          {gap ? `. ${gap}.` : ''}
        </span>
      </figcaption>
      <svg className="pl-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Weekly predicted time, ${chart.points.length} weeks with a prediction`}>
        {chart.targetY !== null ? <line className="pl-chart-target" x1="0" x2={W} y1={chart.targetY} y2={chart.targetY} /> : null}
        <path className="pl-chart-line" d={chart.path} />
        {chart.points.map((pt) => (
          <circle key={pt.weekStart} className="pl-chart-dot" cx={pt.x} cy={pt.y} r="3">
            <title>{`${dayLabel(pt.weekStart)}: ${formatDuration(pt.seconds)}`}</title>
          </circle>
        ))}
      </svg>
      {p.targetSeconds !== null ? <p className="pl-hint">The dashed line is the target, {formatDuration(p.targetSeconds)}.</p> : null}
    </figure>
  )
}
