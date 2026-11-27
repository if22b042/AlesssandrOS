import { useEffect, useState } from 'react'
import type { PlanPreviewData } from '../../../shared/plans'
import type { UniFile } from '../../../main/umberto/types'
import { messageOf, useQuizStats } from '../../plans/hooks'
import { pdfTitle } from '../../plans/model'
import { PlanPreview } from '../../plans/PlanPreview'
import { Button, EmptyState, ErrorState, Skeleton } from '../../ui'
import { Review } from './Review'
import './quiz.css'

function Sources({ onMade }: { onMade: () => void }) {
  const [files, setFiles] = useState<UniFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})

  useEffect(() => {
    let active = true
    window.aos
      .invoke('umberto:courses')
      .then(async (courses) => {
        const ids = [...courses.semesters.flatMap((s) => s.courses), ...courses.collections].map((c) => c.id)
        const lists = await Promise.all(ids.map((course) => window.aos.invoke('umberto:files', { course })))
        if (active) setFiles(lists.flat().filter((f) => f.kind === 'pdf' && f.notes > 0))
      })
      .catch((e: unknown) => active && setError(messageOf(e)))
    return () => {
      active = false
    }
  }, [])

  async function make(file: UniFile): Promise<void> {
    setBusy(file.path)
    try {
      const result = await window.aos.invoke('plans:quiz-generate', { path: file.path })
      setNotes((n) => ({ ...n, [file.path]: result.message }))
      onMade()
    } catch (e) {
      setNotes((n) => ({ ...n, [file.path]: messageOf(e) }))
    } finally {
      setBusy(null)
    }
  }

  if (error) return <p className="field-error">{error}</p>
  if (files === null) return <Skeleton height="6rem" />
  if (files.length === 0) return <p className="qz-hint">Questions are made from your notes. Add a note on a PDF page in the reader, then come back.</p>
  return (
    <ul className="qz-rows">
      {files.map((f) => (
        <li key={f.path} className="qz-source">
          <div className="qz-source-text">
            <span className="qz-name">{pdfTitle(f.path)}</span>
            <span className="qz-hint num">
              {f.path.split('/').slice(0, 2).join('/')}, {f.notes} note{f.notes === 1 ? '' : 's'}
              {notes[f.path] ? `. ${notes[f.path]}` : ''}
            </span>
          </div>
          <Button variant="secondary" busy={busy === f.path} disabled={busy !== null} onClick={() => void make(f)}>
            Make questions
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** Revision quiz (FR-UMB-10/11): due cards, review sessions, exam review blocks, and where the questions come from. */
export function Quiz() {
  const stats = useQuizStats()
  const [reviewing, setReviewing] = useState<string | null | undefined>(undefined)
  const [plan, setPlan] = useState<PlanPreviewData | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  if (reviewing !== undefined) {
    return (
      <section className="screen-body umberto qz">
        <Review
          {...(reviewing !== null ? { path: reviewing } : {})}
          onExit={() => {
            setReviewing(undefined)
            stats.reload()
          }}
        />
      </section>
    )
  }

  async function schedule(milestoneId: string): Promise<void> {
    setBusy(milestoneId)
    setMessage(null)
    try {
      const result = await window.aos.invoke('plans:quiz-review-plan', { milestoneId })
      if (result.ok) setPlan(result.plan)
      else setMessage(result.message)
    } catch (e) {
      setMessage(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  const data = stats.data
  return (
    <section className="screen-body umberto qz">
      <header className="screen-head umb-head">
        <div>
          <h1>Quiz</h1>
          <p className="screen-sub">Revision from your notes</p>
        </div>
        <Button variant="secondary" onClick={() => (window.location.hash = 'umberto')}>
          Back to Umberto
        </Button>
      </header>

      {stats.state === 'loading' ? (
        <Skeleton height="10rem" />
      ) : stats.state === 'error' || !data ? (
        <ErrorState title="The quiz did not load." detail={stats.error} onRetry={stats.reload} />
      ) : (
        <>
          {data.total === 0 ? (
            <EmptyState title="No questions yet. Pick a PDF with notes below and make some." actionLabel="Choose a PDF" onAction={() => document.getElementById('qz-sources')?.scrollIntoView({ block: 'start' })} />
          ) : (
            <div className="qz-hero">
              <p className="qz-figure num">{data.due}</p>
              <div className="qz-hero-text">
                <p className="qz-lead">{data.due === 1 ? 'question is due' : 'questions are due'}</p>
                <p className="qz-hint num">{data.total} in all</p>
              </div>
              <Button variant="primary" disabled={data.due === 0} onClick={() => setReviewing(null)}>
                Start review
              </Button>
            </div>
          )}

          {data.exams.length > 0 ? (
            <section className="qz-section" aria-labelledby="qz-exams">
              <h2 id="qz-exams" className="qz-h2">
                Exams coming up
              </h2>
              <ul className="qz-rows">
                {data.exams.map((e) => (
                  <li key={e.milestoneId} className="qz-source">
                    <div className="qz-source-text">
                      <span className="qz-name">{e.title}</span>
                      <span className="qz-hint num">
                        {e.date}, {e.daysLeft} day{e.daysLeft === 1 ? '' : 's'} left, {e.dueCards} question{e.dueCards === 1 ? '' : 's'} due before it
                      </span>
                    </div>
                    <Button variant="secondary" busy={busy === e.milestoneId} disabled={busy !== null} onClick={() => void schedule(e.milestoneId)}>
                      Schedule review blocks
                    </Button>
                  </li>
                ))}
              </ul>
              {message ? (
                <p className="qz-hint" role="status">
                  {message}
                </p>
              ) : null}
              {plan ? (
                <PlanPreview
                  plan={plan}
                  goalTitle="the exam"
                  colour={undefined}
                  onDone={(m) => {
                    setPlan(null)
                    setMessage(m)
                  }}
                />
              ) : null}
            </section>
          ) : null}

          {data.byPdf.length > 0 ? (
            <section className="qz-section" aria-labelledby="qz-pdfs">
              <h2 id="qz-pdfs" className="qz-h2">
                By PDF
              </h2>
              <ul className="qz-rows">
                {data.byPdf.map((p) => (
                  <li key={p.pdfPath} className="qz-source">
                    <div className="qz-source-text">
                      <span className="qz-name">{pdfTitle(p.pdfPath)}</span>
                      <span className="qz-hint num">
                        {p.due} due of {p.total}
                      </span>
                    </div>
                    <Button variant="secondary" disabled={p.due === 0} onClick={() => setReviewing(p.pdfPath)}>
                      Review this PDF
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="qz-section" id="qz-sources" aria-labelledby="qz-make">
            <h2 id="qz-make" className="qz-h2">
              Make questions
            </h2>
            <Sources onMade={stats.reload} />
          </section>
        </>
      )}
    </section>
  )
}
