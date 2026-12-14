import { useEffect, useState, type FormEvent } from 'react'
import type { ChatTurn, PracticeGoResult } from '../../../main/umberto/types'
import type { Scope } from '../../../shared/umberto'
import { Button } from '../../ui'
import { errorMessage } from '../hooks'
import { useStudyTicker } from '../studyTime'
import './practice.css'

/** Say what you want; Umberto answers with one line saying what it will make, and nothing is made until Go. */
export function PracticeChat({ course, topics, part, onMade }: { course: string; topics: { id: string; title: string }[]; part: 'cards' | 'tests'; onMade: (result: PracticeGoResult) => void }) {
  const [turns, setTurns] = useState<ChatTurn[]>([])
  // Topics ticked here replace "the whole subject"; none ticked = everything.
  const [only, setOnly] = useState<string[]>([])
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
      const result = await window.aos.invoke('umberto:practice-scope', { course, text: request, ...(kind ? { kind } : {}), ...(only.length > 0 ? { only } : {}) })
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
    if (text.trim() !== '' && busy === null) void plan(text.trim(), part === 'tests' ? 'quiz' : 'cards')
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
      <fieldset className="qz-topics">
        <legend className="umb-note">{only.length === 0 ? 'Topics: all (tick to choose)' : `Topics: ${only.length} chosen`}</legend>
        {topics.map((t) => (
          <label key={t.id} className="sj-check">
            <input type="checkbox" checked={only.includes(t.id)} onChange={(e) => setOnly((cur) => (e.target.checked ? [...cur, t.id] : cur.filter((x) => x !== t.id)))} />
            {t.title}
          </label>
        ))}
      </fieldset>
      <form className="umb-row" onSubmit={submit}>
        <input className="field-input" aria-label={part === 'tests' ? 'Ask for a quiz' : 'Ask for cards'} placeholder={part === 'tests' ? 'A hard quiz on lecture 3' : 'More cards on graphs'} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="secondary" busy={busy === 'scope'} disabled={text.trim() === '' || busy !== null}>
          Ask
        </Button>
        {part === 'tests' ? (
          <Button variant="secondary" disabled={busy !== null} onClick={() => void plan('Mock exam on everything', 'mock')}>
            Mock exam
          </Button>
        ) : null}
      </form>
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
