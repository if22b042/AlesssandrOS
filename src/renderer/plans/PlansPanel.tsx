import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { distanceFromTitle, formatDuration, parseTargetSeconds, type PlanPreviewRequest } from '../../shared/plans'
import type { Goal, Milestone } from '../../shared/types'
import { useEntities } from '../lib/useEntities'
import { Button, Field, Segmented, Skeleton } from '../ui'
import { messageOf, usePlanPreviews } from './hooks'
import { PlanPreview } from './PlanPreview'
import { Prediction } from './Prediction'
import { VideoList } from './Videos'
import './plans.css'

type Kind = 'study' | 'training'

const KIND_OPTIONS: { value: Kind; label: string }[] = [
  { value: 'study', label: 'Study' },
  { value: 'training', label: 'Training' },
]

function Select({ label, value, onChange, children, disabled }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <select id={id} className="field-input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </div>
  )
}

const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date())

function useCourseIds(): string[] {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:courses').then(
      (r) => active && setIds(r.semesters.flatMap((s) => s.courses.map((c) => c.id))),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [])
  return ids
}

/** Orazio side panel: generate a study or training plan, review the previews, see the predicted race time and the learning videos. */
export function PlansPanel() {
  const goals = useEntities('goal')
  const milestones = useEntities('milestone')
  const previews = usePlanPreviews()
  const courseIds = useCourseIds()

  const [kind, setKind] = useState<Kind>('study')
  const [goalId, setGoalId] = useState('')
  const [milestoneId, setMilestoneId] = useState('')
  const [courseId, setCourseId] = useState('')
  // What the user typed, valid only for the goal it was typed for; everything else comes from the goal.
  const [typed, setTyped] = useState<{ goalId: string; raceDate?: string; distance?: string; target?: string }>({ goalId: '' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const goalList = useMemo(() => goals.items.map((f) => f.frontmatter), [goals.items])
  const upcoming = useMemo(() => milestones.items.map((f) => f.frontmatter).filter((m) => m.date > today()), [milestones.items])
  const forKind = goalList.filter((g) => (kind === 'study' ? g.goalType === 'study' : g.goalType === 'athletic'))
  const goal: Goal | undefined = forKind.find((g) => g.id === goalId) ?? forKind[0]
  const milestoneChoices: Milestone[] = upcoming.filter((m) => m.goal === goal?.id || m.goal === undefined)
  const milestone = milestoneChoices.find((m) => m.id === milestoneId) ?? milestoneChoices[0]
  const learning = goalList.filter((g) => g.goalType === 'learning')
  const athletic = goalList.filter((g) => g.goalType === 'athletic')
  const colours = useMemo(() => new Map(goalList.map((g) => [g.id, g.colour])), [goalList])
  const titles = useMemo(() => new Map(goalList.map((g) => [g.id, g.title])), [goalList])

  const goalKey = goal?.id ?? ''
  const mine = typed.goalId === goalKey ? typed : { goalId: goalKey }
  const known = goal ? distanceFromTitle(goal.title) : null
  const knownSeconds = goal?.targetValue?.kind === 'time' ? parseTargetSeconds(goal.targetValue.value) : null
  const raceDate = mine.raceDate ?? goal?.targetDate ?? ''
  const distance = mine.distance ?? (known === null ? '' : String(Math.round(known * 100) / 100))
  const target = mine.target ?? (knownSeconds === null ? '' : formatDuration(knownSeconds))
  const setRaceDate = (v: string): void => setTyped({ ...mine, raceDate: v })
  const setDistance = (v: string): void => setTyped({ ...mine, distance: v })
  const setTarget = (v: string): void => setTyped({ ...mine, target: v })

  const distanceKm = Number(distance.replace(',', '.'))
  const targetSeconds = target.trim() === '' ? null : parseTargetSeconds(target)
  const trainingReady = raceDate !== '' && Number.isFinite(distanceKm) && distanceKm > 0 && (target.trim() === '' || targetSeconds !== null)
  const ready = goal !== undefined && (kind === 'study' ? milestone !== undefined : trainingReady)

  async function generate(): Promise<void> {
    if (goal === undefined) return
    const request: PlanPreviewRequest | null =
      kind === 'study'
        ? milestone ? { kind: 'study', goalId: goal.id, milestoneId: milestone.id, ...(courseId ? { courseId } : {}) } : null
        : { kind: 'training', goalId: goal.id, raceDate, distanceKm, ...(targetSeconds !== null ? { targetSeconds } : {}) }
    if (request === null) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const result = await window.aos.invoke('plans:preview', request)
      if (!result.ok) setError(result.message)
      else setMessage('The plan is ready as a preview. Check it on the calendar, then apply.')
      previews.reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pl-panel">
      <section className="pl-section" aria-labelledby="pl-generate">
        <h2 id="pl-generate" className="pl-h2">
          Plan
        </h2>
        <Segmented label="Kind of plan" options={KIND_OPTIONS} value={kind} onChange={(k) => { setKind(k); setGoalId(''); setError(null); setMessage(null) }} />
        {goals.state === 'loading' ? (
          <Skeleton height="6rem" />
        ) : forKind.length === 0 ? (
          <p className="pl-hint">{kind === 'study' ? 'Create a study goal with an exam milestone to plan for it.' : 'Create an athletic goal with a race date to plan for it.'}</p>
        ) : (
          <form
            className="pl-form"
            onSubmit={(e) => {
              e.preventDefault()
              void generate()
            }}
          >
            <Select label="Goal" value={goal?.id ?? ''} onChange={setGoalId}>
              {forKind.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </Select>
            {kind === 'study' ? (
              <>
                <Select label="Exam" value={milestone?.id ?? ''} onChange={setMilestoneId} disabled={milestoneChoices.length === 0}>
                  {milestoneChoices.length === 0 ? <option value="">No upcoming exam</option> : null}
                  {milestoneChoices.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}, {m.date}
                    </option>
                  ))}
                </Select>
                <Select label="Course material" value={courseId} onChange={setCourseId}>
                  <option value="">None</option>
                  {courseIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </Select>
              </>
            ) : (
              <>
                <Field label="Race date" type="date" value={raceDate} onChange={(e) => setRaceDate(e.target.value)} />
                <Field label="Distance in km" inputMode="decimal" value={distance} onChange={(e) => setDistance(e.target.value)} />
                <Field label="Target time" placeholder="1:45:00" value={target} onChange={(e) => setTarget(e.target.value)} error={target.trim() !== '' && targetSeconds === null ? 'Use h:mm:ss or mm:ss' : null} />
              </>
            )}
            <Button type="submit" variant="primary" busy={busy} disabled={!ready}>
              Generate plan
            </Button>
          </form>
        )}
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className="pl-hint" role="status">
            {message}
          </p>
        ) : null}
      </section>

      {previews.data && previews.data.length > 0 ? (
        <section className="pl-section" aria-label="Plans waiting for your decision">
          {previews.data.map((p) => (
            <PlanPreview key={p.planId} plan={p} goalTitle={titles.get(p.goalId) ?? 'a goal'} colour={colours.get(p.goalId)} onDone={(m) => { setMessage(m); previews.reload() }} />
          ))}
        </section>
      ) : null}

      {athletic.length > 0 ? (
        <section className="pl-section" aria-labelledby="pl-predict">
          <h2 id="pl-predict" className="pl-h2">
            Predicted race time
          </h2>
          {athletic.map((g) => (
            <div key={g.id} className="pl-goal">
              <h3 className="pl-h3">{g.title}</h3>
              <Prediction goalId={g.id} />
            </div>
          ))}
        </section>
      ) : null}

      {learning.length > 0 ? (
        <section className="pl-section" aria-labelledby="pl-learn">
          <h2 id="pl-learn" className="pl-h2">
            Learning videos
          </h2>
          {learning.map((g) => (
            <div key={g.id} className="pl-goal">
              <h3 className="pl-h3">{g.title}</h3>
              <VideoList goalId={g.id} canRefresh />
            </div>
          ))}
        </section>
      ) : null}
    </div>
  )
}
