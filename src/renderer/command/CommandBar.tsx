import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ExecuteResponse, InterpretResponse, PendingCommand } from '../../main/command/contract'
import { Button } from '../ui'
import { closesAfter, cycleIndex, enterIntent, isUndoKey } from './model'
import './command.css'

const DEBOUNCE_MS = 120

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong'
}

/** The command bar window (`#command`): one line, the reading of it in plain words, Enter to run. */
export function CommandBar() {
  const [shown, setShown] = useState(0)
  return <Panel key={shown} onReset={() => setShown((n) => n + 1)} />
}

function Panel({ onReset }: { onReset: () => void }) {
  const [text, setText] = useState('')
  const [resp, setResp] = useState<(InterpretResponse & { for: string }) | null>(null)
  const [index, setIndex] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ExecuteResponse | null>(null)
  const [pending, setPending] = useState<PendingCommand[]>([])
  const [pendingId, setPendingId] = useState<string | undefined>(undefined)
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const seq = useRef(0)

  const hide = useCallback(() => void window.aos.invoke('command:hide').catch(() => undefined), [])

  useEffect(() => {
    input.current?.focus()
    window.aos.invoke('command:pending').then(setPending).catch(() => setPending([]))
  }, [])

  // Each time the window is shown (focus) or hidden (blur) the bar starts fresh.
  useEffect(() => {
    const reset = (): void => onReset()
    window.addEventListener('focus', reset)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('focus', reset)
      window.removeEventListener('blur', reset)
    }
  }, [onReset])

  // The window is as tall as the content.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const report = (): void => void window.aos.invoke('command:resize', { height: el.offsetHeight }).catch(() => undefined)
    report()
    const observer = new ResizeObserver(report)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const clean = text.trim()
    const mine = ++seq.current
    if (clean === '') return
    const timer = window.setTimeout(() => {
      window.aos
        .invoke('command:interpret', { text: clean })
        .then((r) => {
          if (seq.current !== mine) return
          setResp({ ...r, for: clean })
          setIndex(0)
          setConfirming(false)
        })
        .catch((e: unknown) => {
          if (seq.current === mine) setResult({ ok: false, message: errorText(e), commandId: null, undoable: false })
        })
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [text])

  const clean = text.trim()
  const items = clean !== '' && resp !== null ? resp.items : []
  const item = items[index]
  const current = resp !== null && resp.for === clean

  function edit(value: string): void {
    setText(value)
    setResult(null)
    setConfirming(false)
    if (pendingId !== undefined && !pending.some((p) => p.id === pendingId && p.raw === value)) setPendingId(undefined)
    if (value.trim() === '') setResp(null)
  }

  async function run(): Promise<void> {
    if (!item || resp === null) return
    setBusy(true)
    try {
      const done = await window.aos.invoke('command:execute', {
        action: item.action,
        raw: clean,
        ...(pendingId !== undefined ? { pendingId } : {}),
      })
      setResult(done)
      setConfirming(false)
      if (done.ok) {
        if (closesAfter(item.action.action)) hide()
        setText('')
        setResp(null)
        setPending((list) => list.filter((p) => p.id !== pendingId))
        setPendingId(undefined)
      }
    } catch (e) {
      setResult({ ok: false, message: errorText(e), commandId: null, undoable: false })
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      hide()
      return
    }
    if (isUndoKey(e, text === '')) {
      e.preventDefault()
      void window.aos.invoke('command:undo').then((r) => setResult({ ok: r.ok, message: r.message, commandId: null, undoable: false }))
      return
    }
    if (e.key === 'Tab' && items.length > 1) {
      e.preventDefault()
      setIndex((i) => cycleIndex(i, items.length))
      setConfirming(false)
      return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    const intent = enterIntent({
      hasText: clean !== '',
      current,
      needsConfirm: item?.confirm ?? false,
      unknown: item?.action.action === 'unknown',
      confirming,
      busy,
    })
    if (intent === 'confirm') setConfirming(true)
    else if (intent === 'execute') void run()
  }

  function dismiss(id: string): void {
    setPending((list) => list.filter((p) => p.id !== id))
    void window.aos.invoke('command:dismiss', { id }).catch(() => undefined)
  }

  function runPending(p: PendingCommand): void {
    setText(p.raw)
    setPendingId(p.id)
    input.current?.focus()
  }

  const hint = !item
    ? ''
    : confirming
      ? 'Press Enter again to confirm'
      : item.confirm
        ? 'Enter to review, then once more to confirm'
        : 'Enter to run'

  return (
    <div className="cmd" ref={root} data-busy={busy || undefined}>
      <input
        ref={input}
        className="cmd-input"
        type="text"
        value={text}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Type a command"
        aria-label="Command"
        aria-describedby="cmd-status"
        autoComplete="off"
        spellCheck={false}
      />
      <div className="cmd-body" id="cmd-status" role="status" aria-live="polite">
        {result ? (
          <p className="cmd-result" data-ok={result.ok || undefined}>
            {result.message}
            {result.ok && result.undoable ? <span className="cmd-hint"> Ctrl+Z to undo</span> : null}
          </p>
        ) : null}
        {clean !== '' && item ? (
          <div className="cmd-reading" data-confirm={confirming || undefined} data-unknown={item.action.action === 'unknown' || undefined}>
            <p className="cmd-summary">{current ? item.summary : 'Reading…'}</p>
            {current && resp?.offline ? <p className="cmd-hint">The local model is not reachable. Explicit syntax still works, such as &ldquo;todo Project: text&rdquo;.</p> : null}
            {current && items.length > 1 ? <p className="cmd-hint">Tab for another reading ({index + 1} of {items.length})</p> : null}
            {current && item.action.action !== 'unknown' ? <p className="cmd-hint">{hint}</p> : null}
          </div>
        ) : null}
        {clean === '' && pending.length > 0 ? (
          <ul className="cmd-pending" aria-label="Commands waiting from mail">
            {pending.map((p) => (
              <li key={p.id} className="cmd-pending-row">
                <span className="cmd-pending-text">{p.raw}</span>
                <Button variant="secondary" onClick={() => runPending(p)}>Run</Button>
                <Button variant="quiet" onClick={() => dismiss(p.id)}>Dismiss</Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}
