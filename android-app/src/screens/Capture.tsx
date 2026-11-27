import { useState, type FormEvent } from 'react'
import type { CaptureResult } from '../lib/api'
import { QueueFullError, submitOrQueue } from '../lib/queue'
import { useApp } from '../state'
import { Button, Field, Note } from '../ui'

export function Capture() {
  const { client, queue, bump, tick } = useApp()
  void tick
  const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [confirming, setConfirming] = useState<CaptureResult | null>(null)

  async function send(confirm: boolean): Promise<void> {
    const text = line.trim()
    if (text === '' || busy) return
    setBusy(true)
    try {
      const out = await submitOrQueue(queue, client, 'capture', text.slice(0, 60), text, { confirm })
      if (out.queued) {
        setMessage({ text: 'Saved on the phone. It goes to the PC when the PC is on.', ok: true })
        setConfirming(null)
        setLine('')
      } else if (out.result.needsConfirmation) {
        setConfirming(out.result)
      } else {
        setConfirming(null)
        setMessage({ text: out.result.message, ok: out.result.ok })
        if (out.result.ok) setLine('')
      }
    } catch (e) {
      setMessage({ text: e instanceof QueueFullError ? e.message : 'Could not save that.', ok: false })
    } finally {
      setBusy(false)
      bump()
    }
  }

  async function confirmHeld(id: string): Promise<void> {
    if (!client) return
    try {
      const r = await queue.confirmHeld(id, client)
      setMessage({ text: r.message, ok: r.ok })
    } catch {
      setMessage({ text: 'The PC is not reachable. Try again later.', ok: false })
    }
    bump()
  }

  const waiting = queue.list().filter((i) => i.kind === 'capture')
  const held = queue.held()

  return (
    <section className="screen">
      <h1>Capture</h1>
      <p className="lead">One line, like the command bar: a block, a milestone, a thought, a workout.</p>
      <form
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          void send(false)
        }}
      >
        <Field id="capture-line" label="Command" value={line} onChange={(e) => { setLine(e.target.value); setConfirming(null) }} maxLength={2000} autoComplete="off" autoCapitalize="none" hint="Example: dentist tomorrow 9:00" />
        <Button type="submit" variant="primary" busy={busy} disabled={line.trim() === ''}>
          Send
        </Button>
      </form>

      {confirming ? (
        <div className="confirm" role="group" aria-label="Confirm">
          <p>{confirming.summary}</p>
          <div className="row">
            <Button variant="primary" busy={busy} onClick={() => void send(true)}>
              Save it
            </Button>
            <Button variant="quiet" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {message ? <Note tone={message.ok ? 'muted' : 'error'}>{message.text}</Note> : null}

      {held.length > 0 ? (
        <div className="list-block">
          <h2>Waiting for your yes</h2>
          <ul className="plain">
            {held.map((h) => (
              <li key={h.id}>
                <span>{h.summary}</span>
                <span className="row">
                  <Button onClick={() => void confirmHeld(h.id)}>Save it</Button>
                  <Button variant="quiet" onClick={() => { queue.discardHeld(h.id); bump() }}>
                    Drop
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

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
    </section>
  )
}
