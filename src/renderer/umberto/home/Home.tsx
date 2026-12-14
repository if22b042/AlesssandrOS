import { useEffect, useState } from 'react'
import type { Guide, GuideExam, HomeView, SubjectSummary } from '../../../main/umberto/types'
import type { PlanPreviewData } from '../../../shared/plans'
import { PlanPreview } from '../../plans/PlanPreview'
import { Button, ErrorState, Skeleton } from '../../ui'
import { errorMessage, useSubjects } from '../hooks'
import { examLabel, nextExam } from '../subjectModel'
import { gradeSummary, updatedLabel } from './homeModel'
import { GradeOverview } from './GradeOverview'
import { HoursBar } from './HoursBar'
import './home.css'

export interface HomeProps {
  refreshKey: number
  today: string
  onSubject: (course: string) => void
  onReview: (course: string, milestoneId: string) => void
  onOpen: (path: string, page?: number) => void
  onDue: () => void
  onShowLibrary: () => void
}

function ExamRow({ exam, toughest, today, onReview, onSubject }: { exam: GuideExam; toughest: boolean; today: string } & Pick<HomeProps, 'onReview' | 'onSubject'>) {
  const [plan, setPlan] = useState<PlanPreviewData | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function planIt(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.aos.invoke('plans:preview', {
        kind: 'study',
        milestoneId: exam.milestoneId,
        courseId: exam.course,
        guide: { hours: Math.max(1, Math.round((exam.hours - exam.doneHours) * 10) / 10), weak: exam.weak, toughness: exam.toughness },
      })
      if (result.ok) setPlan(result.plan)
      else setMessage(result.message)
    } catch (e) {
      setMessage(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="hm-exam">
      <div className="hm-exam-head">
        <h3>{exam.name}</h3>
        <span className="umb-note">
          {exam.title}, {examLabel(exam.date, today)}
        </span>
        <span className="sj-chip">{exam.toughness}</span>
        {toughest ? <span className="sj-chip" data-tone="warm">Toughest</span> : null}
      </div>
      <HoursBar done={exam.doneHours} deserved={exam.hours} />
      {exam.weak.length > 0 ? <p>Work on: {exam.weak.slice(0, 3).join(', ')}</p> : null}
      <p className="umb-note">{exam.reason}</p>
      {exam.grade ? (
        <p className="umb-note">
          {gradeSummary(exam.grade)}
          {exam.grade.estimate ? ' (estimate)' : ''}
        </p>
      ) : null}
      <div className="umb-row">
        <Button variant="secondary" busy={busy} onClick={() => void planIt()}>
          Plan in Orazio
        </Button>
        <Button variant="secondary" onClick={() => onReview(exam.course, exam.milestoneId)}>
          Review page
        </Button>
        <Button variant="quiet" onClick={() => onSubject(exam.course)}>
          Open subject
        </Button>
      </div>
      {message !== null ? (
        <p className="umb-note" role="status">
          {message}
        </p>
      ) : null}
      {plan ? (
        <PlanPreview
          plan={plan}
          goalTitle={exam.title}
          colour={undefined}
          onDone={(m) => {
            setPlan(null)
            setMessage(m)
          }}
        />
      ) : null}
    </li>
  )
}

/** The study guide across all upcoming exams, then where you were, what is due and the subjects. */
export function Home({ refreshKey, today, onSubject, onReview, onOpen, onDue, onShowLibrary }: HomeProps) {
  const [guide, setGuide] = useState<Guide | null>(null)
  const [home, setHome] = useState<HomeView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  const subjects = useSubjects(refreshKey)
  const [reading, setReading] = useState<number | null>(null)

  // While lectures are being read, show how many are left.
  useEffect(() => {
    if (reading === null) return
    const poll = (): void => void window.aos.invoke('umberto:study-status').then((s) => setReading(s.digesting.length), () => {})
    const timer = setInterval(poll, 5000)
    return () => clearInterval(timer)
  }, [reading === null]) // eslint-disable-line react-hooks/exhaustive-deps -- only the on/off state restarts the timer

  async function readAll(): Promise<void> {
    setReading(0)
    try {
      await window.aos.invoke('umberto:study-scan')
      setTimeout(() => void window.aos.invoke('umberto:study-status').then((s) => setReading(s.digesting.length)), 1500)
    } catch {
      setNote('Could not start reading the lectures.')
      setReading(null)
    }
  }

  useEffect(() => {
    let active = true
    // Opening never asks Claude: this reads the saved guide.
    Promise.all([window.aos.invoke('umberto:guide'), window.aos.invoke('umberto:home')]).then(
      ([g, h]) => {
        if (!active) return
        setGuide(g)
        setHome(h)
        setError(null)
      },
      (e: unknown) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [refreshKey, tick])

  async function refresh(): Promise<void> {
    setBusy(true)
    setNote(null)
    try {
      setGuide(await window.aos.invoke('umberto:guide-refresh'))
    } catch {
      setNote('The guide did not update. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  if (error !== null) return <ErrorState title="The study guide did not load." detail={error} onRetry={() => setTick((n) => n + 1)} />
  if (guide === null || home === null) {
    return (
      <div className="umb-skeleton" aria-busy="true" aria-label="Loading the study guide">
        <Skeleton width="16rem" height="2.5rem" />
        <Skeleton width="100%" height="8rem" />
      </div>
    )
  }
  const list: SubjectSummary[] = subjects.load.state === 'ready' ? subjects.load.data : []

  return (
    <div className="hm">
      <section className="sj-section" aria-labelledby="hm-guide-h">
        <div className="sj-section-head">
          <h2 id="hm-guide-h">Study guide</h2>
          {guide.exams.length > 0 ? (
            <span className="umb-row">
              <span className="umb-note">{updatedLabel(guide.made)}</span>
              {guide.backup ? <span className="cl-backup">backup model</span> : null}
              <Button variant="secondary" busy={busy} disabled={!guide.stale && !guide.backup} onClick={() => void refresh()}>
                Refresh guide
              </Button>
            </span>
          ) : null}
        </div>
        {note !== null ? (
          <p className="umb-note" role="status">
            {note}
          </p>
        ) : null}
        {guide.exams.length === 0 ? (
          <p className="umb-note">No exam dates yet. Add one on a subject page.</p>
        ) : (
          <ul className="hm-exams">
            {guide.exams.map((e) => (
              <ExamRow key={e.milestoneId} exam={e} toughest={e.milestoneId === guide.toughest && guide.exams.length > 1} today={today} onReview={onReview} onSubject={onSubject} />
            ))}
          </ul>
        )}
      </section>

      {home.continue || home.due > 0 ? (
        <section className="sj-section" aria-labelledby="hm-now-h">
          <h2 id="hm-now-h">Pick up</h2>
          <div className="umb-row">
            {home.continue ? (
              <Button variant="primary" onClick={() => home.continue && onOpen(home.continue.path, home.continue.page)}>
                Continue {home.continue.name}, page {home.continue.page}
              </Button>
            ) : null}
            {home.due > 0 ? (
              <Button variant="secondary" onClick={onDue}>
                Due today: {home.due} card{home.due === 1 ? '' : 's'}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="sj-section" aria-labelledby="hm-read-h">
        <div className="sj-section-head">
          <h2 id="hm-read-h">Lectures</h2>
          <Button variant="secondary" disabled={reading !== null && reading > 0} onClick={() => void readAll()}>
            Read all lectures
          </Button>
        </div>
        <p className="umb-note" role="status">
          {reading === null ? 'Umberto reads each lecture of this semester once, nearest exam first, then builds topics, cards and the study guide.' : reading > 0 ? `Reading ${reading} lecture${reading === 1 ? '' : 's'}…` : 'Starting…'}
        </p>
      </section>

      <GradeOverview subjects={list} refreshKey={refreshKey} />

      <section className="sj-section" aria-labelledby="hm-subjects-h">
        <h2 id="hm-subjects-h">Subjects</h2>
        <nav className="sj-switch" aria-label="Subjects">
          {list.map((s) => {
            const next = nextExam(s.exams)
            return (
              <button key={s.course} type="button" className="sj-tab" onClick={() => onSubject(s.course)}>
                <span className="sj-tab-name">{s.name}</span>
                {next ? <span className="sj-tab-meta">{examLabel(next.date, today)}</span> : null}
              </button>
            )
          })}
        </nav>
        {subjects.load.state === 'ready' && list.length === 0 ? <p className="umb-note">No subjects in this semester yet. Sync with Moodle, or look through the library.</p> : null}
        <p>
          <Button variant="quiet" onClick={onShowLibrary}>
            Older semesters and collections
          </Button>
        </p>
      </section>
    </div>
  )
}
