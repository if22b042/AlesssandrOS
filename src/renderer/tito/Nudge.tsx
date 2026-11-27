import { useCallback, useState } from 'react'
import { navigate } from '../app/useRoute'
import { Button, ErrorState, Skeleton } from '../ui'
import { messageOf, useAsync } from './useAsync'
import './nudge.css'

type Choice = 'back' | 'snooze'

/** `#nudge`: the full-screen reminder (FR-TIT-07). One click dismisses it; nothing is blocked or closed. */
export function Nudge() {
  const load = useCallback(() => window.aos.invoke('tito:nudge-state'), [])
  const nudge = useAsync(load)
  const [busy, setBusy] = useState<Choice | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  function choose(action: Choice): void {
    setBusy(action)
    setFailure(null)
    window.aos
      .invoke('tito:nudge-action', { action })
      .then(() => navigate('home'))
      .catch((e: unknown) => setFailure(messageOf(e)))
      .finally(() => setBusy(null))
  }

  const view = nudge.data
  return (
    <main className="nd" aria-labelledby="nd-title">
      {nudge.state === 'loading' ? (
        <div className="nd-body" aria-busy="true">
          <Skeleton width="24rem" height="4rem" />
          <Skeleton width="16rem" height="2rem" />
        </div>
      ) : nudge.state === 'error' ? (
        <ErrorState title="The reminder did not load." detail={nudge.error} onRetry={nudge.reload} />
      ) : view === null ? (
        <div className="nd-body">
          <h1 id="nd-title">Nothing to remind you about.</h1>
          <p className="nd-line">The block you were in is over or Tito has no reminder waiting.</p>
          <div className="nd-actions">
            <Button variant="primary" autoFocus onClick={() => navigate('home')}>
              Go to Home
            </Button>
          </div>
        </div>
      ) : (
        <div className="nd-body">
          <h1 id="nd-title">
            {view.blockKind.charAt(0).toUpperCase() + view.blockKind.slice(1)} block: {view.blockTitle}
          </h1>
          <p className="nd-figure num">
            {view.offPlanMinutes}
            <span className="nd-unit"> min</span>
          </p>
          <p className="nd-line">You have been on {view.activity} instead.</p>
          <div className="nd-actions">
            <Button variant="primary" autoFocus busy={busy === 'back'} disabled={busy !== null && busy !== 'back'} onClick={() => choose('back')}>
              Back to it
            </Button>
            <Button variant="secondary" busy={busy === 'snooze'} disabled={busy !== null && busy !== 'snooze'} onClick={() => choose('snooze')}>
              Snooze this block
            </Button>
          </div>
          {failure !== null ? (
            <p className="nd-error" role="alert">
              {failure}
            </p>
          ) : null}
        </div>
      )}
    </main>
  )
}
