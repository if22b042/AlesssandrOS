import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { navigate } from '../app/useRoute'
import { parseHash } from '../lib/routes'
import { Segmented, Skeleton } from '../ui'
import { CatchUp } from './CatchUp'
import { Evening } from './Evening'
import { viewFromHash, type RitualView } from './format'
import { Morning } from './Morning'
import { messageOf, useAsync } from './useAsync'
import { Weekly } from './Weekly'
import './rituals.css'

function subscribe(callback: () => void): () => void {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

const OPTIONS = [
  { value: 'morning', label: 'Morning' },
  { value: 'evening', label: 'Evening' },
  { value: 'weekly', label: 'Week' },
] as const

/** Route `#alessandro` with the sub routes `/morning`, `/evening`, `/weekly` and `/catch-up`. */
export function Rituals() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  const explicit = viewFromHash(hash)
  const loadMode = useCallback(() => window.aos.invoke('rituals:mode'), [])
  const mode = useAsync(loadMode)
  const view: RitualView | undefined = explicit ?? (mode.data ? mode.data.mode : undefined)

  return (
    <div className="rt">
      <header className="rt-head">
        <h1>{TITLES[view ?? 'morning']}</h1>
        {view !== 'catch-up' ? (
          <Segmented
            label="Ritual"
            options={OPTIONS}
            value={view === 'evening' || view === 'weekly' ? view : 'morning'}
            onChange={(v) => navigate(`alessandro/${v}`)}
          />
        ) : null}
      </header>
      {view === undefined ? (
        mode.state === 'error' ? (
          <div className="state state-error" role="alert">
            <p className="state-text">Alessandro could not check how the days went.</p>
            <p className="state-detail">{mode.error}</p>
            <button type="button" className="btn btn-secondary" onClick={mode.reload}>
              Try again
            </button>
          </div>
        ) : (
          <div className="rt-loading">
            <Skeleton height="6rem" />
            <Skeleton height="12rem" />
          </div>
        )
      ) : view === 'morning' ? (
        <Morning mode={mode.data} />
      ) : view === 'evening' ? (
        <Evening />
      ) : view === 'weekly' ? (
        <Weekly />
      ) : (
        <CatchUp gapDays={mode.data?.gapDays ?? 0} />
      )}
    </div>
  )
}

const TITLES: Record<RitualView, string> = {
  morning: 'Buongiorno',
  evening: 'Buonasera',
  weekly: 'Your week',
  'catch-up': 'Welcome back',
}

/**
 * First open of the day after 04:00: shows the morning (or, after two days away, the catch-up) once.
 * Only acts from Home so it never pulls the user out of what they are doing.
 */
export function useMorningAutoOpen(): void {
  useEffect(() => {
    if (parseHash(window.location.hash) !== 'home') return
    let active = true
    void (async () => {
      try {
        const mode = await window.aos.invoke('rituals:mode')
        if (!active || !mode.openToday) return
        await window.aos.invoke('rituals:mark', { event: 'shown' })
        if (active && parseHash(window.location.hash) === 'home') navigate(`alessandro/${mode.mode}`)
      } catch (e) {
        console.warn('[rituals] auto-open skipped:', messageOf(e))
      }
    })()
    return () => {
      active = false
    }
  }, [])
}
