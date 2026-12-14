import { useEffect, useId, useState } from 'react'
import type { ExamView, GuideExam, SubjectSummary, SubjectView, TopicView, UniFile } from '../../main/umberto/types'
import type { CisCourse } from '../../main/cis/types'
import { viennaDate } from '../../shared/plans/clock'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { Markdown } from './ClaudeColumn'
import { ExamInfoBox } from './ExamInfoBox'
import { Checklist } from './Checklist'
import { FileList } from './FileList'
import { errorMessage, useSubject, useSubjects } from './hooks'
import { digestWord, examCountdown, fileFromPath, nextExam, recalledSubject, rememberSubject, shortDate, stateChip, examLabel } from './subjectModel'
import { ActivityView } from './practice/ActivityView'
import { PracticeSection } from './practice/PracticeSection'
import type { Activity } from './practice/practiceModel'
import { GradePosition } from './home/GradePosition'
import { HoursBar } from './home/HoursBar'
import { printSheet } from './printSheet'
import './subject.css'

type Mode = 'explain' | 'work' | 'study' | 'test'
const MODES: { id: Mode; label: string }[] = [
  { id: 'explain', label: 'Explain' },
  { id: 'work', label: 'Work' },
  { id: 'study', label: 'Study' },
  { id: 'test', label: 'Test' },
]

export interface SubjectPageProps {
  course: string
  onOpenFile: (file: UniFile, page?: number) => void
  /** Called after something changed that the switcher shows (an exam date). */
  onChanged?: () => void
  refreshKey?: number
  onReview?: (course: string, milestoneId: string) => void
}

const today = (): string => viennaDate(Date.now())
const baseName = (path: string): string => path.split('/').pop() ?? path

/** Current-semester subjects with a switcher; the last chosen one is remembered. */
export function SubjectsHome({ onOpenFile, onReview, onHome, refreshKey }: Pick<SubjectPageProps, 'onOpenFile' | 'onReview' | 'refreshKey'> & { onHome: () => void }) {
  const { load, reload } = useSubjects(refreshKey ?? 0)
  const [chosen, setChosen] = useState<string | null>(() => recalledSubject(localStorage))

  if (load.state === 'loading') {
    return (
      <div className="umb-skeleton" aria-busy="true" aria-label="Loading subjects">
        <Skeleton width="24rem" height="3.5rem" />
        <Skeleton width="100%" height="6rem" />
        <Skeleton width="100%" height="6rem" />
      </div>
    )
  }
  if (load.state === 'error') return <ErrorState title="Subjects did not load." detail={load.error} onRetry={reload} />

  const subjects: SubjectSummary[] = load.data
  const current = subjects.find((s) => s.course === chosen) ?? subjects[0] ?? null
  const now = today()

  return (
    <div className="sj">
      {current === null ? (
        <EmptyState title="No subjects in this semester yet." actionLabel="Back to home" onAction={onHome} />
      ) : (
        <nav className="sj-switch" aria-label="Subjects">
          {subjects.map((s) => {
            const next = nextExam(s.exams)
            return (
              <button
                key={s.course}
                type="button"
                className="sj-tab"
                aria-current={s.course === current.course ? 'true' : undefined}
                onClick={() => {
                  setChosen(s.course)
                  rememberSubject(localStorage, s.course)
                }}
              >
                <span className="sj-tab-name">{s.name}</span>
                {next ? <span className="sj-tab-meta">{examLabel(next.date, now)}</span> : null}
              </button>
            )
          })}
        </nav>
      )}
      {current !== null ? <SubjectPage key={current.course} course={current.course} onOpenFile={onOpenFile} onChanged={reload} refreshKey={refreshKey} onReview={onReview} /> : null}
      <p className="sj-older">
        <Button variant="quiet" onClick={onHome}>
          Back to home
        </Button>
      </p>
    </div>
  )
}

export function SubjectPage({ course, onOpenFile, onChanged, onReview, refreshKey = 0 }: SubjectPageProps) {
  const [nonce, setNonce] = useState(0)
  const { load, reload } = useSubject(course, nonce + refreshKey)
  const [activity, setActivity] = useState<Activity | null>(null)
  const [mode, setMode] = useState<Mode>('explain')

  if (load.state === 'loading') {
    return (
      <div className="umb-skeleton" aria-busy="true" aria-label="Loading subject">
        <Skeleton width="16rem" height="2.5rem" />
        <Skeleton width="100%" height="4rem" />
        <Skeleton width="100%" height="4rem" />
      </div>
    )
  }
  if (load.state === 'error') return <ErrorState title="This subject did not load." detail={load.error} onRetry={reload} />

  const subject = load.data
  const open = (path: string, page?: number): void => onOpenFile(fileFromPath(path), page)
  const changed = (): void => setNonce((n) => n + 1)

  if (activity !== null) {
    return (
      <article className="sj-page" aria-label={subject.name}>
        <ActivityView
          course={course}
          activity={activity}
          onOpen={open}
          onExit={() => {
            setActivity(null)
            changed()
          }}
        />
      </article>
    )
  }

  return (
    <article className="sj-page" aria-label={subject.name}>
      <Header subject={subject} onAdded={() => { changed(); onChanged?.() }} />
      <nav className="sj-switch" aria-label="Mode">
        {MODES.map((m) => (
          <button key={m.id} type="button" className="sj-tab" aria-current={m.id === mode ? 'true' : undefined} onClick={() => setMode(m.id)}>
            <span className="sj-tab-name">{m.label}</span>
          </button>
        ))}
      </nav>
      {mode === 'explain' ? (
        <>
          <Topics subject={subject} onOpen={open} onStart={setActivity} />
          <Lectures subject={subject} onOpen={open} />
        </>
      ) : null}
      {mode === 'work' ? (
        <>
          <section className="sj-section" aria-labelledby="sj-exam-h">
            <h2 id="sj-exam-h">Exam info</h2>
            <ExamInfoBox course={course} onChanged={changed} />
          </section>
          <Checklist course={course} />
          <FileList course={{ id: course, name: subject.name }} refreshKey={nonce + refreshKey} onOpen={(f) => onOpenFile(f)} onChanged={changed} compact />
        </>
      ) : null}
      {mode === 'study' ? (
        <>
          <ExamHours course={course} nonce={nonce} onReview={onReview} />
          <PracticeSection subject={subject} part="cards" onStart={setActivity} onChanged={changed} />
          <Sheet subject={subject} onUpdated={changed} />
        </>
      ) : null}
      {mode === 'test' ? (
        <>
          <PracticeSection subject={subject} part="tests" onStart={setActivity} onChanged={changed} />
          <section className="sj-section" aria-labelledby="sj-grade-h">
            <h2 id="sj-grade-h">What you need</h2>
            <GradePosition course={course} />
          </section>
        </>
      ) : null}
    </article>
  )
}

/** ECTS, attendance against the course's minimum, and what was missed. */
function CisFacts({ cis }: { cis: CisCourse }) {
  const low = cis.minAttendance !== null && cis.attendance < cis.minAttendance
  const { sessions } = cis
  return (
    <p className="sj-cis umb-note">
      {cis.ects !== null ? (
        <span>
          <b>{cis.ects}</b> ECTS
        </span>
      ) : null}
      <span data-low={low ? 'true' : undefined}>
        Attendance <b>{cis.attendance}%</b>
        {cis.minAttendance !== null ? ` (${cis.minAttendance}% needed${low ? ', you are below it' : ''})` : ''}
      </span>
      {sessions !== null ? (
        <span>
          <b>{sessions.absent}</b> absent, <b>{sessions.excused}</b> excused
        </span>
      ) : null}
    </p>
  )
}

function Header({ subject, onAdded }: { subject: SubjectView; onAdded: () => void }) {
  const now = today()
  const upcoming = subject.exams.filter((e) => e.daysLeft >= 0).sort((a, b) => a.date.localeCompare(b.date))
  const next = nextExam(subject.exams)
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // From CIS (ECTS, attendance). Quiet when it is missing: not signed in, an older semester or no match.
  const [cis, setCis] = useState<CisCourse | null>(null)
  useEffect(() => {
    let active = true
    window.aos.invoke('cis:course', { course: subject.course }).then(
      (c) => active && setCis(c),
      () => active && setCis(null),
    )
    return () => {
      active = false
    }
  }, [subject.course])

  async function add(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await window.aos.invoke('umberto:exam-add', { course: subject.course, date })
      setDate('')
      onAdded()
    } catch (e) {
      setError(errorMessage(e) || 'The exam date was not saved. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <header className="sj-head">
      <h1 className="sj-title">{subject.name}</h1>
      {cis !== null ? <CisFacts cis={cis} /> : null}
      {next ? (
        <p className="sj-next">
          <span className="sj-next-count">{examCountdown(next.date, now)}</span>
          <span className="umb-note">until {next.title} on {shortDate(next.date)}</span>
        </p>
      ) : !subject.current ? null : (
        <form
          className="sj-add-exam"
          onSubmit={(e) => {
            e.preventDefault()
            if (date !== '') void add()
          }}
        >
          <label className="field-label" htmlFor="sj-exam-date">
            Exam date
          </label>
          <div className="umb-row">
            <input id="sj-exam-date" className="field-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <Button type="submit" variant="secondary" busy={busy} disabled={date === ''}>
              Add exam date
            </Button>
          </div>
          {error !== null ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      )}
      {upcoming.length > 1 ? (
        <ul className="sj-exams umb-note">
          {upcoming.map((e: ExamView) => (
            <li key={e.milestoneId}>
              {e.title}: {examLabel(e.date, now)}
            </li>
          ))}
        </ul>
      ) : null}
    </header>
  )
}

function Topics({ subject, onOpen, onStart }: { subject: SubjectView; onOpen: (path: string, page?: number) => void; onStart: (activity: Activity) => void }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const brief = subject.brief
  return (
    <section className="sj-section" aria-labelledby="sj-topics-h">
      <h2 id="sj-topics-h">Topics</h2>
      {brief === null ? (
        <p className="umb-note" role="status">
          {subject.reading > 0 ? `Umberto is still reading the lectures (${subject.reading} left).` : 'Topics appear once Umberto has read the lectures.'}
        </p>
      ) : (
        <>
          {brief.connections.trim() !== '' ? <p className="sj-connections">{brief.connections}</p> : null}
          {brief.topics.length === 0 ? <p className="umb-note">No topics found in the lectures yet.</p> : null}
          <ul className="sj-topics">
            {brief.topics.map((t) => (
              <TopicRow
                key={t.id}
                topic={t}
                course={subject.course}
                open={openId === t.id}
                onToggle={() => setOpenId(openId === t.id ? null : t.id)}
                onStart={onStart}
                onOpen={onOpen}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function TopicRow({ topic, course, open, onToggle, onOpen, onStart }: { onStart: (activity: Activity) => void; topic: TopicView; course: string; open: boolean; onToggle: () => void; onOpen: (path: string, page?: number) => void }) {
  const chip = stateChip(topic.state, topic.refresh)
  const panel = useId()
  return (
    <li className="sj-topic" data-open={open || undefined}>
      <h3 className="sj-topic-h">
        <button type="button" className="sj-topic-btn" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={onToggle}>
          <span className="sj-topic-main">
            <span className="sj-topic-title">{topic.title}</span>
            <span className="sj-topic-sum">{topic.summary}</span>
          </span>
          <span className="sj-chips">
            <span className="sj-chip" data-tone={chip.tone}>
              {chip.label}
            </span>
            {chip.refresh !== null ? <span className="sj-refresh">{chip.refresh}</span> : null}
          </span>
          <span className="sj-caret" aria-hidden="true" />
        </button>
      </h3>
      {open ? <TopicDetail id={panel} topic={topic} course={course} onOpen={onOpen} onStart={onStart} /> : null}
    </li>
  )
}

function TopicDetail({ id, topic, course, onOpen, onStart }: { onStart: (activity: Activity) => void; id: string; topic: TopicView; course: string; onOpen: (path: string, page?: number) => void }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; markdown: string; provider: string }>({ status: 'loading' })
  const [tick, setTick] = useState(0)
  const [regenerate, setRegenerate] = useState(false)

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:topic', { course, topic: topic.id, ...(regenerate ? { regenerate: true } : {}) }).then(
      (r) => active && setState({ status: 'ready', markdown: r.markdown, provider: r.provider }),
      () => active && setState({ status: 'error' }),
    )
    return () => {
      active = false
    }
  }, [course, topic.id, tick]) // eslint-disable-line react-hooks/exhaustive-deps -- `regenerate` is read when `tick` changes

  return (
    <div id={id} className="sj-detail">
      {state.status === 'loading' ? (
        <p className="umb-note" role="status">
          Umberto is writing this up.
        </p>
      ) : state.status === 'error' ? (
        <p className="umb-note" role="status">
          The detail did not load. Try again in a moment.
        </p>
      ) : (
        <>
          {state.provider === 'opencode' ? <p className="umb-note"><span className="cl-backup">backup model</span></p> : null}
          <Markdown text={state.markdown} />
        </>
      )}
      {topic.pages.length > 0 ? (
        <ul className="sj-pages" aria-label="Pages">
          {topic.pages.flatMap((p) =>
            p.pages.map((n) => (
              <li key={`${p.file}:${n}`}>
                <button type="button" className="cl-cite" onClick={() => onOpen(p.file, n)} aria-label={`Open ${baseName(p.file)} at page ${n}`}>
                  {baseName(p.file)} p. {n}
                </button>
              </li>
            )),
          )}
        </ul>
      ) : null}
      <div className="umb-row">
        <Button variant="secondary" onClick={() => onStart({ kind: 'teach', topic: topic.id })}>
          Teach it to Umberto
        </Button>
        {topic.cards > 0 ? (
          <Button variant="secondary" onClick={() => onStart({ kind: 'cards', topic: topic.id })}>
            Review its cards
          </Button>
        ) : null}
      </div>
      <Button
        variant="quiet"
        disabled={state.status === 'loading'}
        onClick={() => {
          setRegenerate(true)
          setState({ status: 'loading' })
          setTick((n) => n + 1)
        }}
      >
        Regenerate
      </Button>
    </div>
  )
}

function Lectures({ subject, onOpen }: { subject: SubjectView; onOpen: (path: string) => void }) {
  return (
    <section className="sj-section" aria-labelledby="sj-lectures-h">
      <h2 id="sj-lectures-h">Lectures</h2>
      {subject.lectures.length === 0 ? (
        <p className="umb-note">No lecture PDFs yet.</p>
      ) : (
        <ul className="sj-list">
          {subject.lectures.map((l) => (
            <li key={l.path} className="sj-row">
              <span className="sj-row-name">{l.name}</span>
              <span className="umb-note">{digestWord(l.digest, l.queued)}</span>
              <Button variant="secondary" onClick={() => onOpen(l.path)} aria-label={`Read ${l.name}`}>
                Read
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Sheet({ subject, onUpdated }: { subject: SubjectView; onUpdated: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const sheet = subject.sheet

  async function update(): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      await window.aos.invoke('umberto:sheet', { course: subject.course })
      onUpdated()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sj-section" aria-labelledby="sj-sheet-h">
      <div className="sj-section-head">
        <h2 id="sj-sheet-h">One-page sheet</h2>
        <span className="umb-row">
          {subject.sheetCanUpdate ? (
            <Button variant="secondary" busy={busy} onClick={() => void update()}>
              Update sheet
            </Button>
          ) : null}
          {sheet !== null ? (
            <Button variant="secondary" onClick={printSheet}>
              Print
            </Button>
          ) : null}
        </span>
      </div>
      {error ? (
        <p className="umb-note" role="status">
          The sheet did not update. Try again in a moment.
        </p>
      ) : null}
      {sheet === null ? (
        <p className="umb-note">
          {subject.sheetCanUpdate ? 'Topics are ready to go on the sheet. Use Update sheet.' : 'The sheet grows as topics reach Can explain.'}
        </p>
      ) : (
        <div className="sj-sheet" data-print-sheet>
          {sheet.provider === 'opencode' ? <p className="umb-note"><span className="cl-backup">backup model</span></p> : null}
          <Markdown text={sheet.markdown} />
        </div>
      )}
    </section>
  )
}

/** Hours done against hours deserved for this subject's next exam, with its review page. */
function ExamHours({ course, nonce, onReview }: { course: string; nonce: number; onReview?: SubjectPageProps['onReview'] }) {
  const [exam, setExam] = useState<GuideExam | null>(null)
  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:guide').then(
      (g) => active && setExam(g.exams.filter((e) => e.course === course).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null),
      () => {},
    )
    return () => {
      active = false
    }
  }, [course, nonce])
  if (exam === null) return null
  return (
    <div className="umb-row">
      <HoursBar done={exam.doneHours} deserved={exam.hours} />
      {onReview ? (
        <Button variant="secondary" onClick={() => onReview(course, exam.milestoneId)}>
          Review page
        </Button>
      ) : null}
    </div>
  )
}
