import { useState, type CSSProperties, type FormEvent } from 'react'
import { encodeRaceTarget, formatDuration, parseRaceTarget, parseTargetSeconds, RACE_DISTANCES } from '../../shared/plans'
import { GOAL_COLOURS, type Constraint, type EntityFile, type Goal } from '../../shared/types'
import { goalVar } from '../lib/dayLine'
import type { Entities } from '../lib/useEntities'
import { Button, EmptyState, ErrorState, Field, Meter, Skeleton } from '../ui'
import { baseFields, deleteEntity, errorMessage, writeEntity } from './data'
import { formatTime, parseClock } from './dates'
import { CheckField, SelectField, TimeField } from './forms'
import { COLOUR_NAMES, formatLongDate, GOAL_TYPE_LABELS, weekdayShortName } from './format'
import type { Progress } from './grids'

function Loading() {
  return (
    <div className="panel-skeleton">
      <Skeleton height="2.5rem" />
      <Skeleton height="2.5rem" />
      <Skeleton height="2.5rem" />
    </div>
  )
}

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`
}

function FormError({ message }: { message: string | null }) {
  return message ? (
    <p className="field-error" role="alert">
      {message}
    </p>
  ) : null
}

// ---- Goals ---------------------------------------------------------------------------------------

export interface GoalsPanelProps {
  goals: Entities<'goal'>
  progress: ReadonlyMap<string, Progress>
  today: string
}

export function GoalsPanel({ goals, progress, today }: GoalsPanelProps) {
  const [editing, setEditing] = useState<EntityFile<Goal> | 'new' | null>(null)

  if (editing !== null) {
    return <GoalForm key={editing === 'new' ? 'new' : editing.frontmatter.id} existing={editing === 'new' ? null : editing} today={today} onClose={() => setEditing(null)} />
  }

  return (
    <section className="panel" aria-labelledby="goals-title">
      <header className="panel-head">
        <h2 id="goals-title">Goals</h2>
        <Button variant="secondary" onClick={() => setEditing('new')}>
          New goal
        </Button>
      </header>
      {goals.state === 'loading' ? <Loading /> : null}
      {goals.state === 'error' ? <ErrorState title="Goals could not be loaded." detail={goals.error} onRetry={goals.reload} /> : null}
      {goals.state === 'empty' ? <EmptyState title="Goals give blocks a colour and a purpose." actionLabel="Create a goal" onAction={() => setEditing('new')} /> : null}
      {goals.state === 'full' ? (
        <ul className="panel-list">
          {goals.items.map((file) => {
            const g = file.frontmatter
            const p = progress.get(g.id) ?? { plannedMin: 0, doneMin: 0 }
            return (
              <li key={g.id} className="oz-goal" style={{ '--goal-colour': goalVar(g.colour) } as CSSProperties}>
                <div className="oz-goal-head">
                  <span className="oz-goal-swatch" aria-hidden="true" />
                  <p className="oz-goal-title">{g.title}</p>
                  <Button variant="quiet" onClick={() => setEditing(file)} aria-label={`Edit goal ${g.title}`}>
                    Edit
                  </Button>
                </div>
                <p className="oz-goal-meta">
                  {`${GOAL_TYPE_LABELS[g.goalType]}, ${COLOUR_NAMES[g.colour] ?? 'no colour'}${g.targetDate ? `, target ${formatLongDate(g.targetDate)}` : ', no target date'}`}
                </p>
                <Meter label={`${g.title}, progress this week`} value={p.doneMin} max={p.plannedMin} colour={goalVar(g.colour)} />
                <p className="oz-goal-meta num">{p.plannedMin === 0 ? 'Nothing planned this week.' : `${hours(p.doneMin)} done of ${hours(p.plannedMin)} planned this week`}</p>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

function GoalForm({ existing, today, onClose }: { existing: EntityFile<Goal> | null; today: string; onClose: () => void }) {
  const current = existing?.frontmatter
  const [title, setTitle] = useState(current?.title ?? '')
  const [goalType, setGoalType] = useState<string>(current?.goalType ?? 'study')
  const [startDate, setStartDate] = useState(current?.startDate ?? today)
  const [targetDate, setTargetDate] = useState(current?.targetDate ?? '')
  const [colour, setColour] = useState<string>(current?.colour ?? 'goal-1')
  const race = parseRaceTarget(current?.targetValue)
  const [raceKm, setRaceKm] = useState(String(race?.distanceKm ?? 10))
  const [raceTime, setRaceTime] = useState(race ? formatDuration(race.targetSeconds).replace(/^(\d+:\d{2})$/, '0:$1') : '')
  const [videos, setVideos] = useState(String(current?.targetValue?.kind === 'videos-per-week' ? current.targetValue.value : 3))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (title.trim() === '') return setError('Give the goal a title.')
    const raceSeconds = parseTargetSeconds(raceTime)
    const videoCount = Number(videos)
    if (goalType === 'athletic' && raceTime.trim() !== '' && (raceSeconds === null || !/^\d{1,2}:\d{2}:\d{2}$/.test(raceTime.trim()))) return setError('Write the target time as h:mm:ss, for example 1:45:00.')
    if (goalType === 'learning' && !(Number.isInteger(videoCount) && videoCount >= 1 && videoCount <= 7)) return setError('Videos per week is a number from 1 to 7.')
    if (startDate === '') return setError('Pick a start date.')
    if (targetDate !== '' && targetDate < startDate) return setError('The target date is before the start.')
    setBusy(true)
    setError(null)
    try {
      const next: Goal = {
        ...(current ?? { ...baseFields(), type: 'goal' as const }),
        title: title.trim(),
        goalType: goalType as Goal['goalType'],
        startDate,
        colour: colour as Goal['colour'],
      } as Goal
      if (targetDate !== '') next.targetDate = targetDate
      else delete next.targetDate
      if (goalType === 'athletic' && raceSeconds !== null) next.targetValue = encodeRaceTarget(Number(raceKm), raceSeconds)
      else if (goalType === 'learning') next.targetValue = { kind: 'videos-per-week', value: videoCount }
      else delete next.targetValue
      await writeEntity(next, existing?.body ?? '', existing?.path)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function remove(): Promise<void> {
    if (!current) return
    setBusy(true)
    try {
      await deleteEntity('goal', current.id)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form className="editor" onSubmit={(e) => void submit(e)} aria-labelledby="goal-form-title">
      <h2 id="goal-form-title">{existing ? 'Edit goal' : 'New goal'}</h2>
      <Field label="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
      <SelectField
        label="Type"
        value={goalType}
        options={(Object.keys(GOAL_TYPE_LABELS) as Goal['goalType'][]).map((value) => ({ value, label: GOAL_TYPE_LABELS[value] }))}
        onChange={setGoalType}
      />
      {goalType === 'athletic' ? (
        <>
          <SelectField
            label="Race distance"
            value={raceKm}
            options={RACE_DISTANCES.map((d) => ({ value: String(d.km), label: d.label }))}
            onChange={setRaceKm}
          />
          <Field label="Target time" value={raceTime} onChange={(e) => setRaceTime(e.target.value)} placeholder="1:45:00" inputMode="numeric" hint="h:mm:ss. Optional." />
        </>
      ) : null}
      {goalType === 'learning' ? (
        <Field label="Videos per week" type="number" min={1} max={7} step={1} value={videos} onChange={(e) => setVideos(e.target.value)} hint="From 1 to 7." />
      ) : null}
      <Field label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
      <Field label="Target date" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} hint="Optional." />
      <fieldset className="swatches">
        <legend className="field-label">Colour</legend>
        <div className="swatch-row" role="radiogroup" aria-label="Goal colour">
          {GOAL_COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={colour === c}
              aria-label={COLOUR_NAMES[c] ?? c}
              title={COLOUR_NAMES[c] ?? c}
              className="swatch"
              style={{ '--swatch': goalVar(c) } as CSSProperties}
              onClick={() => setColour(c)}
            />
          ))}
        </div>
        <p className="field-hint">{`Selected: ${COLOUR_NAMES[colour] ?? colour}`}</p>
      </fieldset>
      <FormError message={error} />
      <div className="editor-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Save
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        {existing ? (
          <Button variant="quiet" onClick={() => void remove()}>
            Delete
          </Button>
        ) : null}
      </div>
    </form>
  )
}

// ---- Constraints ---------------------------------------------------------------------------------

const CONSTRAINT_KINDS: { value: Constraint['kind']; label: string }[] = [
  { value: 'sleep', label: 'Sleep' },
  { value: 'meal', label: 'Meal' },
  { value: 'commute', label: 'Commute' },
  { value: 'work', label: 'Work' },
  { value: 'other', label: 'Other' },
]

function weekdaySummary(days: number[]): string {
  if (days.length === 7) return 'every day'
  return [...days].sort((a, b) => a - b).map(weekdayShortName).join(', ')
}

export function ConstraintsPanel({ constraints }: { constraints: Entities<'constraint'> }) {
  const [editing, setEditing] = useState<EntityFile<Constraint> | 'new' | null>(null)

  if (editing !== null) {
    return <ConstraintForm key={editing === 'new' ? 'new' : editing.frontmatter.id} existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
  }

  return (
    <section className="panel" aria-labelledby="constraints-title">
      <header className="panel-head">
        <h2 id="constraints-title">Constraints</h2>
        <Button variant="secondary" onClick={() => setEditing('new')}>
          New window
        </Button>
      </header>
      <p className="panel-note">Sleep, meals, commutes and work windows. They are drawn behind the grid and warn when a block lands on one.</p>
      {constraints.state === 'loading' ? <Loading /> : null}
      {constraints.state === 'error' ? <ErrorState title="Constraints could not be loaded." detail={constraints.error} onRetry={constraints.reload} /> : null}
      {constraints.state === 'empty' ? <EmptyState title="No windows yet. Add your sleep first." actionLabel="Add a window" onAction={() => setEditing('new')} /> : null}
      {constraints.state === 'full' ? (
        <ul className="panel-list">
          {constraints.items.map((file) => {
            const c = file.frontmatter
            return (
              <li key={c.id} className="oz-task">
                <div className="oz-task-head">
                  <p className="oz-task-title">{c.label}</p>
                  <Button variant="quiet" onClick={() => setEditing(file)} aria-label={`Edit ${c.label}`}>
                    Edit
                  </Button>
                </div>
                <p className="oz-goal-meta num">{`${c.startTime} to ${c.endTime}, ${weekdaySummary(c.weekdays)}`}</p>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

function ConstraintForm({ existing, onClose }: { existing: EntityFile<Constraint> | null; onClose: () => void }) {
  const current = existing?.frontmatter
  const [label, setLabel] = useState(current?.label ?? '')
  const [kind, setKind] = useState<string>(current?.kind ?? 'sleep')
  const [startTime, setStartTime] = useState(current?.startTime ?? '23:00')
  const [endTime, setEndTime] = useState(current?.endTime ?? '07:00')
  const [weekdays, setWeekdays] = useState<number[]>(current?.weekdays ?? [1, 2, 3, 4, 5, 6, 7])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function toggle(day: number): void {
    setWeekdays((list) => (list.includes(day) ? list.filter((d) => d !== day) : [...list, day].sort((a, b) => a - b)))
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (label.trim() === '') return setError('Give the window a label.')
    if (Number.isNaN(parseClock(startTime)) || Number.isNaN(parseClock(endTime))) return setError('Set a start and an end time.')
    if (weekdays.length === 0) return setError('Pick at least one weekday.')
    setBusy(true)
    setError(null)
    try {
      const next: Constraint = {
        ...(current ?? { ...baseFields(), type: 'constraint' as const }),
        label: label.trim(),
        kind: kind as Constraint['kind'],
        startTime: formatTime(parseClock(startTime)),
        endTime: formatTime(parseClock(endTime)),
        weekdays,
      } as Constraint
      await writeEntity(next, existing?.body ?? '', existing?.path)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function remove(): Promise<void> {
    if (!current) return
    setBusy(true)
    try {
      await deleteEntity('constraint', current.id)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form className="editor" onSubmit={(e) => void submit(e)} aria-labelledby="constraint-form-title">
      <h2 id="constraint-form-title">{existing ? 'Edit window' : 'New window'}</h2>
      <Field label="Label" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus required />
      <SelectField label="Kind" value={kind} options={CONSTRAINT_KINDS} onChange={setKind} />
      <div className="editor-row">
        <TimeField label="From" value={startTime} onChange={setStartTime} />
        <TimeField label="To" value={endTime} onChange={setEndTime} hint="If earlier than From, the window runs past midnight." />
      </div>
      <fieldset className="editor-days">
        <legend className="field-label">On these days</legend>
        {[1, 2, 3, 4, 5, 6, 7].map((day) => (
          <CheckField key={day} label={weekdayShortName(day)} checked={weekdays.includes(day)} onChange={() => toggle(day)} />
        ))}
      </fieldset>
      <FormError message={error} />
      <div className="editor-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Save
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        {existing ? (
          <Button variant="quiet" onClick={() => void remove()}>
            Delete
          </Button>
        ) : null}
      </div>
    </form>
  )
}
