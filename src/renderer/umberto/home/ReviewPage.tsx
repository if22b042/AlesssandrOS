import { useEffect, useState } from 'react'
import type { ReviewView } from '../../../main/umberto/types'
import { Button, ErrorState, Skeleton } from '../../ui'
import { Markdown } from '../ClaudeColumn'
import { errorMessage } from '../hooks'
import { CardsReview } from '../practice/CardsReview'
import { shortDay } from '../practice/practiceModel'
import { printSheet } from '../printSheet'
import { useStudyTicker } from '../studyTime'
import { examLabel } from '../subjectModel'
import './home.css'

export interface ReviewPageProps {
  course: string
  milestoneId: string
  today: string
  onOpen: (path: string, page?: number) => void
}

/** The last days before an exam: what you have down, and what to go through again. */
export function ReviewPage({ course, milestoneId, today, onOpen }: ReviewPageProps) {
  const [view, setView] = useState<ReviewView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [topic, setTopic] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useStudyTicker(topic === null ? course : null, 'review')

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:review', { course, milestoneId }).then(
      (v) => active && setView(v),
      (e: unknown) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [course, milestoneId, tick])

  if (error !== null) return <ErrorState title="The review page did not load." detail={error} onRetry={() => setTick((n) => n + 1)} />
  if (view === null) return <Skeleton height="14rem" />
  if (topic !== null) {
    return (
      <CardsReview
        course={course}
        topic={topic}
        onExit={() => {
          setTopic(null)
          setTick((n) => n + 1)
        }}
      />
    )
  }
  const { exam, down, repeat } = view

  return (
    <div className="hm">
      <header className="sj-head">
        <h1 className="sj-title">{exam.title}</h1>
        <p className="umb-note">
          {course.split('/').pop()}, {examLabel(exam.date, today)}
        </p>
      </header>

      <section className="sj-section" aria-labelledby="rv-down-h">
        <h2 id="rv-down-h">What you have down</h2>
        {down.topics.length === 0 ? <p className="umb-note">No topic is exam-ready yet. They land here as they get there.</p> : null}
        <ul className="sj-list">
          {down.topics.map((t) => (
            <li key={t.id} className="sj-row">
              <span className="sj-row-name">{t.title}</span>
            </li>
          ))}
          {down.mocks.map((m) => (
            <li key={m.made} className="sj-row">
              <span className="sj-row-name">Mock exam, {shortDay(m.made)}</span>
              <span className="umb-note">
                Grade {m.grade}, {m.percent}%
              </span>
            </li>
          ))}
        </ul>
        {down.sheet !== null ? (
          <>
            <div className="umb-row">
              <Button variant="secondary" onClick={printSheet}>
                Print the sheet
              </Button>
            </div>
            <div className="sj-sheet" data-print-sheet>
              <Markdown text={down.sheet} />
            </div>
          </>
        ) : null}
      </section>

      <section className="sj-section" aria-labelledby="rv-repeat-h">
        <h2 id="rv-repeat-h">Repetition</h2>
        {repeat.length === 0 ? <p className="umb-note">Nothing left on the list.</p> : null}
        <ul className="hm-exams">
          {repeat.map((r) => (
            <li key={r.topic.id} className="hm-exam">
              <div className="hm-exam-head">
                <h3>{r.topic.title}</h3>
                {r.weak ? <span className="sj-chip" data-tone="warm">Needs work</span> : null}
              </div>
              <ul className="sj-pages" aria-label={`Pages of ${r.topic.title}`}>
                {r.topic.pages.map((p) => (
                  <li key={p.file}>
                    <button type="button" className="cl-cite" onClick={() => onOpen(p.file, p.pages[0])}>
                      {p.file.split('/').pop()} p. {p.pages.join(', ')}
                    </button>
                  </li>
                ))}
              </ul>
              {r.cards > 0 ? (
                <div>
                  <Button variant="secondary" onClick={() => setTopic(r.topic.id)}>
                    Go through {r.cards} card{r.cards === 1 ? '' : 's'}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
