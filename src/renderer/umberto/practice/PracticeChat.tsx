import { useEffect, useState, type FormEvent } from 'react'
import type { ChatTurn, PracticeGoResult } from '../../../main/umberto/types'
import type { Scope } from '../../../shared/umberto'
import { Button } from '../../ui'
import { errorMessage } from '../hooks'
import { useStudyTicker } from '../studyTime'
import './practice.css'

/** Say what you want; Umberto answers with one line saying what it will make, and nothing is made until Go. */
export function PracticeChat({ course, onMade }: { course: string; onMade: (result: PracticeGoResult) => void }) {
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [text, setText] = useState('')
  const [pending, setPending] = useState<{ scope: Scope; line: string; text: string } | null>(null)
  const [busy, setBusy] = useState<'scope' | 'go' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Reading the subject page is not practice: time counts once something was asked.
  const [used, setUsed] = useState(false)
  useStudyTicker(used ? course : null, 'practice')

  const refresh = (): Promise<void> => window.aos.invoke('umberto:practice-chat', { course }).then(setTurns, () => {})
  useEffect(() => {
    void refresh()
  }, [course]) // eslint-disable-line react-hooks/exhaustive-deps -- `refresh` only depends on the course

  async function plan(request: string, kind?: Scope['kind']): Promise<void> {
    setUsed(true)
    setBusy('scope')
    setError(null)
    try {
      const result = await window.aos.invoke('umberto:practice-scope', { course, text: request, ...(kind ? { kind } : {}) })
      setPending({ ...result, text: request })
      setText('')
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function go(): Promise<void> {
    if (!pending) return
    setBusy('go')
    setError(null)
    try {
      const result = await window.aos.invoke('umberto:practice-go', { course, scope: pending.scope })
      setPending(null)
      await refresh()
      onMade(result)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (text.trim() !== '' && busy === null) void plan(text.trim())
  }

  return (
    <div className="qz-answer-box">
      {turns.length > 0 ? (
        <ul className="qz-turns" aria-live="polite">
          {turns.slice(-4).map((t, i) => (
            <li key={`${t.at}-${i}`} className="qz-turn" data-role={t.role}>
              {t.text}
            </li>
          ))}
        </ul>
      ) : null}
      {pending ? (
        <div className="qz-scope" role="status">
          <p>{pending.line}</p>
          <Button variant="primary" busy={busy === 'go'} onClick={() => void go()}>
            Go
          </Button>
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={() => {
              setText(pending.text)
              setPending(null)
            }}
          >
            Edit
          </Button>
        </div>
      ) : null}
      <form className="umb-row" onSubmit={submit}>
        <input className="field-input" aria-label="Ask for cards or a quiz" placeholder="More cards on graphs, or a hard quiz on lecture 3" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="secondary" busy={busy === 'scope'} disabled={text.trim() === '' || busy !== null}>
          Ask
        </Button>
        <Button variant="secondary" disabled={busy !== null} onClick={() => void plan('Mock exam on everything', 'mock')}>
          Mock exam
        </Button>
      </form>
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
