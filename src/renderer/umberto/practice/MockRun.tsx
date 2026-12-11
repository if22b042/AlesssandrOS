import { useEffect, useRef, useState } from 'react'
import type { MockRecord } from '../../../main/umberto/types'
import { GRADE_NAMES } from '../../../shared/umberto'
import { Button, Skeleton } from '../../ui'
import { Markdown } from '../ClaudeColumn'
import { errorMessage } from '../hooks'
import { Feedback } from './Feedback'
import { clock } from './practiceModel'
import { useStudyTicker } from '../studyTime'
import './practice.css'

export interface MockRunProps {
  course: string
  id: string
  onOpen: (path: string, page?: number) => void
}

/** A timed mock exam: pause and resume, answers saved as you go, graded on the Austrian scale when finished. */
export function MockRun({ course, id, onOpen }: MockRunProps) {
  useStudyTicker(course, 'mock')
  const [mock, setMock] = useState<MockRecord | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [paused, setPaused] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seconds = useRef(0)
  const running = useRef(false)

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:mock-get', { course, id }).then(
      (rec) => {
        if (!active) return
        if (!rec) return setFailed('That mock exam is gone.')
        setMock(rec)
        setTexts(Object.fromEntries(rec.answers.map((a) => [a.itemId, a.text])))
        setPaused(rec.paused)
        seconds.current = rec.elapsedSec
        setElapsed(rec.elapsedSec)
      },
      (e: unknown) => active && setFailed(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [course, id])

  const live = mock !== null && mock.finished === null && !paused
  useEffect(() => {
    running.current = live
    if (!live) return
    const t = window.setInterval(() => {
      seconds.current += 1
      setElapsed(seconds.current)
    }, 1000)
    return () => window.clearInterval(t)
  }, [live])

  // Leaving a running mock pauses it, so the clock does not run while it is closed.
  useEffect(
    () => () => {
      if (running.current) void window.aos.invoke('umberto:mock-pause', { course, id, elapsedSec: seconds.current, paused: true }).catch(() => {})
    },
    [course, id],
  )

  if (failed !== null) {
    return (
      <p className="field-error" role="alert">
        The mock exam did not load. {failed}
      </p>
    )
  }
  if (mock === null) return <Skeleton height="14rem" />
  const current: MockRecord = mock
  const done = current.finished !== null

  async function save(itemId: string): Promise<void> {
    const text = texts[itemId] ?? ''
    if (done || text === (current.answers.find((a) => a.itemId === itemId)?.text ?? '')) return
    try {
      setMock(await window.aos.invoke('umberto:mock-answer', { course, id, itemId, text, elapsedSec: seconds.current }))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  async function pause(next: boolean): Promise<void> {
    setPaused(next)
    try {
      await window.aos.invoke('umberto:mock-pause', { course, id, elapsedSec: seconds.current, paused: next })
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  async function finish(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      for (const item of current.items) await save(item.id)
      setMock(await window.aos.invoke('umberto:mock-finish', { course, id, elapsedSec: seconds.current }))
      setConfirming(false)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const left = current.durationMin * 60 - elapsed

  return (
    <section className="qz-card" aria-label="Mock exam">
      {done ? (
        <div className="qz-reveal" role="status">
          {current.result ? (
            <>
              <h2 className="qz-title">
                Grade {current.result.grade}, {GRADE_NAMES[current.result.grade as keyof typeof GRADE_NAMES]}
              </h2>
              <p className="qz-lead num">{current.result.percent}%</p>
              <p>{current.result.costliest}</p>
            </>
          ) : (
            <>
              <p className="qz-hint">Your answers are saved. Some could not be graded right now.</p>
              <div className="qz-row">
                <Button variant="primary" busy={busy} onClick={() => void finish()}>
                  Grade now
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="qz-bar">
          <span className="qz-clock" role="timer" aria-label="Time left">
            {clock(left)}
          </span>
          <span className="qz-hint">{left <= 0 ? 'Time is up. Finish when you are ready.' : current.format}</span>
          <Button variant="secondary" onClick={() => void pause(!paused)}>
            {paused ? 'Resume' : 'Pause'}
          </Button>
        </div>
      )}

      {paused && !done ? (
        <p className="qz-lead">Paused. The questions are hidden until you resume.</p>
      ) : (
        current.items.map((item, i) => {
          const grade = current.answers.find((a) => a.itemId === item.id)?.grade
          return (
            <div key={item.id} className="qz-item">
              <h3>
                {i + 1}. <span className="qz-hint num">{item.points} points</span>
              </h3>
              <Markdown text={item.question} />
              <textarea
                className="qz-textarea"
                aria-label={`Answer to question ${i + 1}`}
                value={texts[item.id] ?? ''}
                readOnly={done || busy}
                onChange={(e) => setTexts((t) => ({ ...t, [item.id]: e.target.value }))}
                onBlur={() => void save(item.id)}
              />
              {done && grade ? <Feedback item={item} grade={grade} onOpen={onOpen} /> : null}
            </div>
          )
        })
      )}

      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {!done ? (
        <div className="qz-row">
          {confirming ? (
            <>
              <Button variant="primary" busy={busy} onClick={() => void finish()}>
                Hand it in
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                Keep writing
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => setConfirming(true)}>
              Finish
            </Button>
          )}
        </div>
      ) : null}
    </section>
  )
}
