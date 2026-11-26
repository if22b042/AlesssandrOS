import { useState } from 'react'
import type { CatchUpResult } from '../../main/rituals/types'
import { navigate } from '../app/useRoute'
import { Button, Field } from '../ui'
import { messageOf } from './useAsync'

/** FR-AL-30..33: neutral, two choices, never an overdue list. */
export function CatchUp({ gapDays }: { gapDays: number }) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState<'lighter' | 'fresh' | null>(null)
  const [result, setResult] = useState<CatchUpResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function choose(choice: 'lighter' | 'fresh'): Promise<void> {
    setBusy(choice)
    setError(null)
    try {
      const text = answer.trim()
      setResult(await window.aos.invoke('rituals:catch-up', { choice, ...(text ? { answer: text } : {}) }))
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  if (result) {
    return (
      <div className="rt-body">
        <p className="rt-hero-line">All set.</p>
        <p className="rt-quiet num">
          {result.marked} {result.marked === 1 ? 'block' : 'blocks'} set aside. {result.suggested}{' '}
          {result.suggested === 1 ? 'suggestion is' : 'suggestions are'} waiting.
        </p>
        <div className="rt-actions">
          <Button variant="primary" onClick={() => navigate('alessandro/morning')}>
            Start today
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="rt-body">
      <p className="rt-hero-line num">
        You were away {gapDays} {gapDays === 1 ? 'day' : 'days'}.
      </p>
      <Field label="What happened? Optional, one line, kept private." value={answer} maxLength={200} onChange={(e) => setAnswer(e.target.value)} />
      <div className="rt-choice-big">
        <button type="button" className="rt-big" disabled={busy !== null} aria-busy={busy === 'lighter' || undefined} onClick={() => void choose('lighter')}>
          <span className="rt-big-title">Lighter re-plan</span>
          <span className="rt-big-text">Suggestions to reschedule what still matters. The rest is let go.</span>
        </button>
        <button type="button" className="rt-big" disabled={busy !== null} aria-busy={busy === 'fresh' || undefined} onClick={() => void choose('fresh')}>
          <span className="rt-big-title">Fresh start</span>
          <span className="rt-big-text">Everything missed is archived. Nothing is carried over.</span>
        </button>
      </div>
      {error ? (
        <p className="rt-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
