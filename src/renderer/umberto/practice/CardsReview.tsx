import { useEffect, useMemo, useState } from 'react'
import type { QuizCardView, QuizSession } from '../../../shared/plans'
import { ANSWER_BUTTONS, dueIn, pdfTitle, shuffledChoices } from '../../plans/model'
import { messageOf } from '../../plans/hooks'
import { Button, EmptyState, ErrorState, Skeleton } from '../../ui'
import { useStudyTicker } from '../studyTime'
import './practice.css'

export interface CardsReviewProps {
  /** Without a course the session takes what is due across all subjects. */
  course?: string
  /** Limit the session to one topic. */
  topic?: string
  onExit: () => void
}

type Load = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ready'; session: QuizSession }

function daysUntil(due: string, today: string): number {
  return Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

/** One review session (FR-UMB-11): question, answer, then how well it went; the card is rescheduled by main (SM-2-like). */
export function CardsReview({ course, topic, onExit }: CardsReviewProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [tick, setTick] = useState(0)
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [answered, setAnswered] = useState<{ card: QuizCardView; next: QuizCardView | null }[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos.invoke('plans:quiz-session', { ...(course === undefined ? {} : { course }), ...(topic === undefined ? {} : { topic }), limit: 30 }).then(
      (session) => active && setLoad({ state: 'ready', session }),
      (e: unknown) => active && setLoad({ state: 'error', error: messageOf(e) }),
    )
    return () => {
      active = false
    }
  }, [course, topic, tick])

  const cards = load.state === 'ready' ? load.session.cards : []
  const card = cards[index]
  useStudyTicker(course ?? (card ? card.pdfPath.split('/').slice(0, 2).join('/') : null), 'practice')
  const choices = useMemo(() => (card?.choices ? shuffledChoices(card.choices, card.id) : null), [card])
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date())

  async function grade(value: number): Promise<void> {
    if (!card) return
    setBusy(true)
    setError(null)
    try {
      const next = await window.aos.invoke('plans:quiz-answer', { id: card.id, grade: value })
      setAnswered((a) => [...a, { card, next }])
      setIndex((i) => i + 1)
      setPicked(null)
      setRevealed(false)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  if (load.state === 'loading') return <Skeleton height="14rem" />
  if (load.state === 'error') return <ErrorState title="The review did not load." detail={load.error} onRetry={() => setTick((n) => n + 1)} />
  if (cards.length === 0) {
    return <EmptyState title="Nothing is due. Questions come back when their time is up." actionLabel="Done" onAction={onExit} />
  }

  if (!card) {
    const soonest = answered.map((a) => a.next).filter((n): n is QuizCardView => n !== null).sort((a, b) => a.due.localeCompare(b.due))[0]
    return (
      <section className="qz-done" aria-live="polite">
        <h2 className="qz-title">Review done</h2>
        <p className="qz-lead num">
          {answered.length} question{answered.length === 1 ? '' : 's'} reviewed.
          {load.session.dueCount > cards.length ? ` ${load.session.dueCount - cards.length} more are due.` : ''}
        </p>
        {soonest ? <p className="qz-hint">The next one is due {dueIn(daysUntil(soonest.due, today))}.</p> : null}
        <div className="qz-row">
          {load.session.dueCount > cards.length ? (
            <Button
              variant="primary"
              onClick={() => {
                setIndex(0)
                setAnswered([])
                setTick((n) => n + 1)
              }}
            >
              Keep going
            </Button>
          ) : null}
          <Button variant={load.session.dueCount > cards.length ? 'secondary' : 'primary'} onClick={onExit}>
            Done
          </Button>
        </div>
      </section>
    )
  }

  const correct = picked !== null && picked === card.answer
  return (
    <section className="qz-card" aria-label={`Question ${index + 1} of ${cards.length}`}>
      <p className="qz-hint num">
        {index + 1} of {cards.length}, {pdfTitle(card.pdfPath)}, page {card.page}
      </p>
      <h2 className="qz-question">{card.question}</h2>

      {choices ? (
        <ul className="qz-choices">
          {choices.map((c) => (
            <li key={c}>
              <button
                type="button"
                className="qz-choice"
                data-state={revealed ? (c === card.answer ? 'right' : c === picked ? 'wrong' : undefined) : undefined}
                aria-pressed={picked === c}
                disabled={revealed}
                onClick={() => {
                  setPicked(c)
                  setRevealed(true)
                }}
              >
                {c}
              </button>
            </li>
          ))}
        </ul>
      ) : !revealed ? (
        <Button variant="primary" onClick={() => setRevealed(true)}>
          Show answer
        </Button>
      ) : null}

      {revealed ? (
        <div className="qz-reveal" role="status">
          {choices ? <p className="qz-hint">{correct ? 'Right.' : 'The answer is:'}</p> : <p className="qz-hint">Answer</p>}
          {!choices || !correct ? <p className="qz-answer">{card.answer}</p> : null}
          <p className="qz-hint">How did it go?</p>
          <div className="qz-row" role="group" aria-label="How well did you know it">
            {ANSWER_BUTTONS.map((b) => (
              <Button key={b.grade} variant={b.grade === 4 ? 'primary' : 'secondary'} disabled={busy} onClick={() => void grade(b.grade)}>
                {b.label}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div>
        <Button variant="quiet" onClick={onExit}>
          Stop for now
        </Button>
      </div>
    </section>
  )
}
