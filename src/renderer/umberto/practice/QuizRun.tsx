import { useEffect, useState } from 'react'
import type { QuizRecord } from '../../../main/umberto/types'
import { Button, ErrorState, Skeleton } from '../../ui'
import { Markdown } from '../ClaudeColumn'
import { errorMessage } from '../hooks'
import { Feedback } from './Feedback'
import { useStudyTicker } from '../studyTime'
import './practice.css'

export interface QuizRunProps {
  course: string
  id: string
  onOpen: (path: string, page?: number) => void
  onExit: () => void
}

/** Open questions, one at a time: answer in your own words, then see what was right and what was missing. */
export function QuizRun({ course, id, onOpen, onExit }: QuizRunProps) {
  useStudyTicker(course, 'quiz')
  const [quiz, setQuiz] = useState<QuizRecord | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:quiz-get', { course, id }).then(
      (rec) => {
        if (!active) return
        if (!rec) return setFailed('That quiz is gone.')
        setQuiz(rec)
        const first = rec.items.findIndex((i) => !rec.answers.some((a) => a.itemId === i.id))
        const at = first === -1 ? 0 : first
        setIndex(at)
        setText(rec.answers.find((a) => a.itemId === rec.items[at]?.id)?.text ?? '')
      },
      (e: unknown) => active && setFailed(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [course, id])

  if (failed !== null) return <ErrorState title="The quiz did not load." detail={failed} onRetry={onExit} />
  if (quiz === null) return <Skeleton height="14rem" />
  const item = quiz.items[index]
  if (!item) return null
  const answer = quiz.answers.find((a) => a.itemId === item.id)

  function go(next: number): void {
    setIndex(next)
    setError(null)
    setText(quiz?.answers.find((a) => a.itemId === quiz.items[next]?.id)?.text ?? '')
  }

  async function run(request: () => Promise<QuizRecord>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setQuiz(await request())
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="qz-card" aria-label={`Question ${index + 1} of ${quiz.items.length}`}>
      <p className="qz-hint num">
        {index + 1} of {quiz.items.length}, {item.points} points
      </p>
      <div className="qz-lead">
        <Markdown text={item.question} />
      </div>
      <div className="qz-answer-box">
        <label className="field-label" htmlFor="qz-text">
          Your answer
        </label>
        <textarea id="qz-text" className="qz-textarea" value={text} readOnly={answer !== undefined || busy} onChange={(e) => setText(e.target.value)} />
        {answer === undefined ? (
          <div className="qz-row">
            <Button variant="primary" busy={busy} disabled={text.trim() === ''} onClick={() => void run(() => window.aos.invoke('umberto:quiz-answer', { course, id, itemId: item.id, text }))}>
              Check answer
            </Button>
          </div>
        ) : null}
      </div>
      {answer !== undefined ? (
        answer.grade ? (
          <Feedback item={item} grade={answer.grade} onOpen={onOpen} />
        ) : (
          <div className="qz-reveal" role="status">
            <p className="qz-hint">Saved. It could not be graded right now.</p>
            <div className="qz-row">
              <Button variant="secondary" busy={busy} onClick={() => void run(async () => (await window.aos.invoke('umberto:grade-pending', { course, kind: 'quiz', id })) as QuizRecord)}>
                Grade now
              </Button>
            </div>
          </div>
        )
      ) : null}
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="qz-row">
        <Button variant="secondary" disabled={index === 0 || busy} onClick={() => go(index - 1)}>
          Previous
        </Button>
        {index + 1 < quiz.items.length ? (
          <Button variant="secondary" disabled={busy} onClick={() => go(index + 1)}>
            Next
          </Button>
        ) : (
          <Button variant="secondary" disabled={busy} onClick={onExit}>
            Done
          </Button>
        )}
      </div>
    </section>
  )
}
