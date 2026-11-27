import { useState, type FormEvent } from 'react'
import { QueueFullError, submitOrQueue } from '../lib/queue'
import { longDate } from '../lib/format'
import { useApp } from '../state'
import { Button, Note } from '../ui'

export function Thoughts() {
  const { client, queue, thoughts, bump, tick, sync } = useApp()
  void tick
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    const value = text.trim()
    if (value === '' || busy) return
    setBusy(true)
    try {
      const out = await submitOrQueue(queue, client, 'thought', value.slice(0, 60), value)
      if (out.queued) {
        setMessage({ text: 'Saved on the phone. It goes to the PC when the PC is on.', ok: true })
        setText('')
      } else {
        setMessage({ text: out.result.message, ok: out.result.ok })
        if (out.result.ok) {
          setText('')
          void sync()
        }
      }
    } catch (err) {
      setMessage({ text: err instanceof QueueFullError ? err.message : 'Could not save that.', ok: false })
    } finally {
      setBusy(false)
      bump()
    }
  }

  const days = Object.keys(thoughts).sort().reverse()
  const waiting = queue.list().filter((i) => i.kind === 'thought')

  return (
    <section className="screen">
      <h1>Thoughts</h1>
      <p className="lead">Up to three a day. They stay on your PC and this phone.</p>
      <form className="stack" onSubmit={(e) => void save(e)}>
        <div className="field">
          <label htmlFor="thought-text">A thought</label>
          <textarea id="thought-text" rows={4} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
        </div>
        <Button type="submit" variant="primary" busy={busy} disabled={text.trim() === ''}>
          Save thought
        </Button>
      </form>
      {message ? <Note tone={message.ok ? 'muted' : 'error'}>{message.text}</Note> : null}

      {waiting.length > 0 ? (
        <div className="list-block">
          <h2>Not sent yet</h2>
          <ul className="plain">
            {waiting.map((i) => (
              <li key={i.id}>
                <span>{i.label}</span>
                <Button variant="quiet" onClick={() => { queue.discard(i.id); bump() }}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {days.length === 0 ? (
        <p className="empty">No thoughts yet.</p>
      ) : (
        days.map((d) => (
          <div key={d} className="list-block">
            <h2>{longDate(d)}</h2>
            <ul className="plain">
              {(thoughts[d] ?? []).map((t, i) => (
                <li key={`${d}-${i}`}>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}
