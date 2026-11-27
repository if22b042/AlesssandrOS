import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { WeatherData } from '../../main/wiring/types'
import { formatDuration, goalDistanceKm, goalTargetSeconds } from '../../shared/plans'
import type { Block, Goal } from '../../shared/types'
import { navigate } from '../app/useRoute'
import { goalVar } from '../lib/dayLine'
import { useEntities } from '../lib/useEntities'
import { lookAtThis, toRows } from '../emilio/model'
import { conditionText, temperatureText } from '../matteo/model'
import { weekDates } from '../orazio/dates'
import { goalProgress } from '../orazio/grids'
import { usePrediction } from '../plans/hooks'
import { VideoList } from '../plans'
import { Meter, Skeleton } from '../ui'

const MAX_GOALS = 3

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** Important mail this week, as a link to Emilio. Nothing is shown when there is none. */
function MailGlance({ today }: { today: string }) {
  const days = useEntities('mail-day')
  const rows = useMemo(() => toRows(days.items.map((f) => f.frontmatter)), [days.items])
  if (days.state === 'loading') return <Skeleton width="9rem" height="1.25rem" />
  if (days.state === 'error') return <p className="glance-quiet">Mail is not available.</p>
  const count = lookAtThis(rows, today).length
  if (count === 0) return null
  return (
    <p className="glance-line">
      <button type="button" className="glance-link" onClick={() => navigate('emilio')}>
        {count === 1 ? '1 important mail' : `${count} important mails`}
      </button>
    </p>
  )
}

/** Today's weather in one line (Matteo). */
function WeatherGlance({ today }: { today: string }) {
  const [data, setData] = useState<WeatherData | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    window.aos.invoke('weather:get').then(
      (d) => active && setData(d),
      () => active && setFailed(true),
    )
    return () => {
      active = false
    }
  }, [])
  if (failed) return <p className="glance-quiet">The weather is not available.</p>
  if (data === undefined) return <Skeleton width="12rem" height="1.25rem" />
  if (data === null) return <p className="glance-quiet">No forecast yet.</p>
  const day = data.daily.find((d) => d.date === today)
  const code = data.current?.weatherCode ?? day?.weatherCode
  const temp = data.current?.temperature
  const parts = [
    code === undefined ? null : conditionText(code),
    temp === undefined ? null : `${temperatureText(temp)} °C`,
    day ? `${temperatureText(day.tMin)} to ${temperatureText(day.tMax)} °C today` : null,
    day && day.precipitationProbabilityMax >= 30 ? `${Math.round(day.precipitationProbabilityMax)}% rain` : null,
  ].filter((p): p is string => p !== null)
  return (
    <p className="glance-line">
      <button type="button" className="glance-link" onClick={() => navigate('matteo')}>
        {parts.join(', ')}
      </button>
    </p>
  )
}

/** Planned vs done this week for up to three active goals. */
function GoalsGlance({ goals, blocks, today }: { goals: Goal[]; blocks: Block[]; today: string }) {
  const active = useMemo(
    () => goals.filter((g) => g.startDate <= today && (g.targetDate === undefined || g.targetDate >= today)).slice(0, MAX_GOALS),
    [goals, today],
  )
  const progress = useMemo(() => {
    const days = weekDates(today)
    return goalProgress(blocks, days[0] ?? today, days[6] ?? today)
  }, [blocks, today])
  if (active.length === 0) return null
  return (
    <ul className="glance-goals" aria-label="Goals this week">
      {active.map((g) => {
        const p = progress.get(g.id) ?? { plannedMin: 0, doneMin: 0 }
        return (
          <li key={g.id} className="glance-goal" style={{ '--goal-colour': goalVar(g.colour) } as CSSProperties}>
            <p className="glance-goal-title">{g.title}</p>
            <Meter label={`${g.title}, progress this week`} value={p.doneMin} max={p.plannedMin} colour={goalVar(g.colour)} />
            <p className="glance-quiet num">{p.plannedMin === 0 ? 'Nothing planned this week.' : `${hours(p.doneMin)} of ${hours(p.plannedMin)}`}</p>
          </li>
        )
      })}
    </ul>
  )
}

/** Predicted race time for an athletic goal that has a target: the figure with its unit, the target beside it. */
function PredictionGlance({ goal }: { goal: Goal }) {
  const load = usePrediction(goal.id)
  const target = goalTargetSeconds(goal)
  if (load.state === 'loading') return <Skeleton width="14rem" height="3rem" />
  if (load.state === 'error' || !load.data) return <p className="glance-quiet">The race prediction is not available.</p>
  const p = load.data
  const km = goalDistanceKm(goal)
  const where = `${goal.title}${km === null ? '' : `, ${Math.round(km * 10) / 10} km`}`
  if (p.seconds === null) {
    return (
      <div className="glance-prediction">
        <p className="glance-quiet">{where}</p>
        <p className="glance-quiet">{p.note ?? 'No prediction yet. Log a run in Carmine.'}</p>
      </div>
    )
  }
  return (
    <div className="glance-prediction">
      <p className="glance-quiet">{where}</p>
      <p className="glance-figure num" aria-label={`Predicted ${formatDuration(p.seconds)}`}>
        {formatDuration(p.seconds)}
        <span className="glance-unit">{p.seconds >= 3600 ? 'h:mm:ss' : 'min:sec'}</span>
        {target !== null ? <span className="glance-target">target {formatDuration(target)}</span> : null}
      </p>
    </div>
  )
}

export interface GlanceProps {
  today: string
  goals: Goal[]
  blocks: Block[]
}

/** The quiet row below the day line (FR-SYS-05). The night clock and day line stay the hero. */
export function Glance({ today, goals, blocks }: GlanceProps) {
  const racing = goals.find((g) => g.goalType === 'athletic' && goalTargetSeconds(g) !== null)
  const learning = goals.some((g) => g.goalType === 'learning')
  return (
    <section className="home-section glance" aria-label="Also today">
      <div className="glance-row">
        <MailGlance today={today} />
        <WeatherGlance today={today} />
      </div>
      <GoalsGlance goals={goals} blocks={blocks} today={today} />
      {racing ? <PredictionGlance goal={racing} /> : null}
      {learning ? (
        <div className="glance-videos">
          <h2>Videos this week</h2>
          <VideoList />
        </div>
      ) : null}
    </section>
  )
}
