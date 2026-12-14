import { useEffect, useState } from 'react'
import type { PracticeGoResult, PracticeList, SubjectView } from '../../../main/umberto/types'
import type { PlanPreviewData } from '../../../shared/plans'
import { messageOf } from '../../plans/hooks'
import { PlanPreview } from '../../plans/PlanPreview'
import { Button } from '../../ui'
import { PracticeChat } from './PracticeChat'
import { shortDay, type Activity } from './practiceModel'
import './practice.css'

/** Review blocks before the next exam, planned into Orazio (FR-UMB-11). */
function ReviewBlocks({ milestoneId }: { milestoneId: string }) {
  const [plan, setPlan] = useState<PlanPreviewData | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function schedule(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.aos.invoke('plans:quiz-review-plan', { milestoneId })
      if (result.ok) setPlan(result.plan)
      else setMessage(result.message)
    } catch (e) {
      setMessage(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="qz-row">
        <Button variant="secondary" busy={busy} onClick={() => void schedule()}>
          Schedule review blocks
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
          goalTitle="the exam"
          colour={undefined}
          onDone={(m) => {
            setPlan(null)
            setMessage(m)
          }}
        />
      ) : null}
    </>
  )
}

export function PracticeSection({ subject, part, onStart, onChanged }: { subject: SubjectView; part: 'cards' | 'tests'; onStart: (activity: Activity) => void; onChanged: () => void }) {
  const [list, setList] = useState<PracticeList | null>(null)
  const { due, total, mistakeLine, mocks } = subject.practice
  const exam = subject.exams.filter((e) => e.daysLeft >= 0).sort((a, b) => a.date.localeCompare(b.date))[0]

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:practice-list', { course: subject.course }).then(
      (l) => active && setList(l),
      () => {},
    )
    return () => {
      active = false
    }
  }, [subject])

  function made(result: PracticeGoResult): void {
    if (result.kind === 'quiz') onStart({ kind: 'quiz', id: result.quiz.id })
    else if (result.kind === 'mock') onStart({ kind: 'mock', id: result.mock.id })
    else onChanged()
  }

  return (
    <section className="sj-section" aria-labelledby="sj-practice-h">
      <div className="sj-section-head">
        <h2 id="sj-practice-h">{part === 'cards' ? 'Cards' : 'Quizzes and mock exams'}</h2>
        {part === 'cards' ? (
          <Button variant={due > 0 ? 'primary' : 'secondary'} disabled={due === 0} onClick={() => onStart({ kind: 'cards' })}>
            {due > 0 ? `Review ${due} due` : 'Nothing due'}
          </Button>
        ) : null}
      </div>
      {part === 'cards' ? <p className="umb-note">{total === 0 ? 'A few starter cards appear once Umberto has read the lectures.' : `${total} card${total === 1 ? '' : 's'} in this subject.`}</p> : null}
      {mistakeLine !== null ? <p>{mistakeLine}</p> : null}
      {subject.brief !== null && subject.brief.topics.length > 0 ? <PracticeChat course={subject.course} topics={subject.brief.topics} part={part} onMade={made} /> : null}
      {part === 'tests' && !(subject.brief !== null && subject.brief.topics.length > 0) ? <p className="umb-note">Quizzes and mock exams appear once Umberto has read the lectures.</p> : null}
      {part === 'tests' && (mocks.length > 0 || (list?.quizzes.length ?? 0) > 0) ? (
        <ul className="sj-list">
          {mocks.slice(0, 3).map((m) => (
            <li key={m.id} className="sj-row">
              <span className="sj-row-name">Mock exam, {shortDay(m.made)}</span>
              <span className="umb-note">{m.grade !== null ? `Grade ${m.grade}, ${m.percent}%` : m.finished ? 'Waiting for grading' : 'Not finished'}</span>
              <Button variant="secondary" onClick={() => onStart({ kind: 'mock', id: m.id })}>
                Open
              </Button>
            </li>
          ))}
          {(list?.quizzes ?? []).slice(0, 3).map((q) => (
            <li key={q.id} className="sj-row">
              <span className="sj-row-name">Quiz, {shortDay(q.made)}</span>
              <Button variant="secondary" onClick={() => onStart({ kind: 'quiz', id: q.id })}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {part === 'cards' && exam !== undefined && total > 0 ? <ReviewBlocks milestoneId={exam.milestoneId} /> : null}
    </section>
  )
}
