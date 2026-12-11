import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { TeachRecord } from '../../../main/umberto/types'
import { Button, Skeleton } from '../../ui'
import { Markdown } from '../ClaudeColumn'
import { errorMessage } from '../hooks'
import { useStudyTicker } from '../studyTime'
import './practice.css'

export interface TeachRunProps {
  course: string
  topic: string
  onOpen: (path: string, page?: number) => void
}

/** Teach it to Umberto: you explain, Claude plays a smart student who keeps asking. */
export function TeachRun({ course, topic, onOpen }: TeachRunProps) {
  useStudyTicker(course, 'teach')
  const [session, setSession] = useState<TeachRecord | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const started = useRef<Promise<TeachRecord> | null>(null)

  useEffect(() => {
    let active = true
    started.current ??= window.aos.invoke('umberto:teach-start', { course, topic })
    started.current.then(
      (rec) => active && setSession(rec),
      (e: unknown) => active && setFailed(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [course, topic])

  if (failed !== null) {
    return (
      <p className="field-error" role="alert">
        Teaching did not start. {failed}
      </p>
    )
  }
  if (session === null) return <Skeleton height="14rem" />
  const outcome = session.outcome

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!session || text.trim() === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      setSession(await window.aos.invoke('umberto:teach-turn', { course, id: session.id, text }))
      setText('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="qz-card" aria-label="Teach it to Umberto">
      <ul className="qz-turns" aria-live="polite">
        {session.turns.map((t, i) => (
          <li key={i} className="qz-turn" data-role={t.role}>
            {t.role === 'assistant' ? <Markdown text={t.text} /> : t.text}
            {t.provider === 'opencode' ? <span className="cl-backup">backup model</span> : null}
          </li>
        ))}
      </ul>
      {outcome ? (
        <div className="qz-reveal" role="status">
          <p className="qz-score">{outcome.ok ? 'You got it across.' : 'Worth another read.'}</p>
          {!outcome.ok && outcome.file !== undefined ? (
            <p>
              <button type="button" className="cl-cite" onClick={() => onOpen(outcome.file ?? '', outcome.page)}>
                {outcome.file.split('/').pop()} p. {outcome.page}
              </button>
            </p>
          ) : null}
        </div>
      ) : (
        <form className="qz-answer-box" onSubmit={(e) => void send(e)}>
          <label className="field-label" htmlFor="qz-teach">
            Explain it
          </label>
          <textarea id="qz-teach" className="qz-textarea" value={text} readOnly={busy} onChange={(e) => setText(e.target.value)} />
          <div className="qz-row">
            <Button type="submit" variant="primary" busy={busy} disabled={text.trim() === ''}>
              Send
            </Button>
          </div>
        </form>
      )}
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
