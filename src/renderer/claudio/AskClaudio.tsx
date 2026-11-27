import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { askFailureText, buildAskInput, snapshotToText, type AskTask, type ScreenSnapshot } from '../ui/contextMenuModel'
import { Button, Field, Skeleton } from '../ui'
import { closeAskClaudio, currentAsk, subscribeAsk } from './askStore'
import './claudio.css'

type Phase = { kind: 'idle' } | { kind: 'working'; task: AskTask } | { kind: 'done'; task: AskTask; text: string } | { kind: 'failed'; text: string }

/** "Ask Claudio about this": a summary of what is on screen, written locally or by Claude, chosen each time. */
export function AskClaudio() {
  const snapshot = useSyncExternalStore(subscribeAsk, currentAsk)
  return snapshot ? <AskDialog key={snapshotKey(snapshot)} snapshot={snapshot} /> : null
}

const keys = new WeakMap<ScreenSnapshot, number>()
let lastKey = 0
function snapshotKey(s: ScreenSnapshot): number {
  if (!keys.has(s)) keys.set(s, ++lastKey)
  return keys.get(s)!
}

function AskDialog({ snapshot }: { snapshot: ScreenSnapshot }) {
  const ref = useRef<HTMLDialogElement>(null)
  const run = useRef(0)
  const [question, setQuestion] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (!d || d.open) return
    d.showModal()
    d.querySelector('input')?.focus()
  }, [])

  function dismiss(): void {
    run.current++ // a late answer is dropped
    ref.current?.close() // hands focus back to what had it before
    closeAskClaudio()
  }

  async function ask(task: AskTask): Promise<void> {
    const mine = ++run.current
    setPhase({ kind: 'working', task })
    setCopied(false)
    try {
      const r = await window.aos.invoke('ai:run', { task, input: buildAskInput(snapshot, question) })
      if (mine !== run.current) return
      setPhase(r.ok && r.output ? { kind: 'done', task, text: r.output.trim() } : { kind: 'failed', text: askFailureText(task, r) })
    } catch {
      if (mine === run.current) setPhase({ kind: 'failed', text: askFailureText(task, {}) })
    }
  }

  function copy(text: string): void {
    navigator.clipboard.writeText(text).then(() => setCopied(true), () => undefined)
  }

  const working = phase.kind === 'working'

  return (
    <dialog
      ref={ref}
      className="ask"
      aria-labelledby="ask-title"
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
    >
      <h2 id="ask-title">Ask Claudio</h2>
      <p className="ask-subject">
        About: <strong>{snapshot.subject}</strong>
        <span className="ask-screen"> · {snapshot.screen}</span>
      </p>
      <details className="ask-reads">
        <summary>What Claudio reads</summary>
        <pre className="ask-text">{snapshotToText(snapshot)}</pre>
      </details>
      <Field
        label="Ask something about it (optional)"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        maxLength={500}
        disabled={working}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !working) void ask('screen-summary')
        }}
      />
      <div className="ask-choices">
        <div className="ask-choice">
          <Button variant="primary" busy={working && phase.task === 'screen-summary'} disabled={working} onClick={() => void ask('screen-summary')}>
            Summarise on this PC
          </Button>
          <p className="ask-hint">Written by the local model. Nothing leaves this PC.</p>
        </div>
        <div className="ask-choice">
          <Button variant="secondary" busy={working && phase.task === 'screen-ask'} disabled={working} onClick={() => void ask('screen-ask')}>
            Ask Claude
          </Button>
          <p className="ask-hint">Claude only gets a short neutral summary written on this PC, never the screen itself. Your question is sent as you typed it.</p>
        </div>
      </div>
      <div className="ask-answer" aria-live="polite">
        {phase.kind === 'working' && (
          <div role="status" className="ask-working">
            <p className="ask-hint">{phase.task === 'screen-summary' ? 'Reading it on this PC…' : 'Writing a neutral summary, then asking Claude…'}</p>
            <Skeleton height="1em" width="90%" />
            <Skeleton height="1em" width="70%" />
            <Skeleton height="1em" width="80%" />
          </div>
        )}
        {phase.kind === 'failed' && <p className="ask-failed">{phase.text}</p>}
        {phase.kind === 'done' && (
          <>
            <p className="ask-result">{phase.text}</p>
            <div className="ask-actions">
              <Button variant="secondary" onClick={() => copy(phase.text)}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
              <Button variant="quiet" onClick={() => void ask(phase.task)}>
                Ask again
              </Button>
            </div>
          </>
        )}
      </div>
      <div className="ask-actions">
        <Button variant="quiet" onClick={dismiss}>
          {working ? 'Cancel' : 'Close'}
        </Button>
      </div>
    </dialog>
  )
}
