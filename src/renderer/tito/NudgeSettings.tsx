import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { NUDGE_KINDS, resolveNudges, type NudgeSettings as NudgeValues } from '../../shared/tito'
import type { Settings } from '../../shared/types'
import { Button, ErrorState, Field, Skeleton, Switch } from '../ui'
import { listText, parseList, parseMinutes } from './format'
import { messageOf } from './useAsync'

/** Kinds where the person sits at the PC; the rest can still be given an allowed list. Game blocks never nudge (BR-08). */
const KINDS = NUDGE_KINDS.filter((k) => k !== 'game')

interface Draft {
  enabled: boolean
  notify: string
  fullscreen: string
  allowed: Record<string, string>
}

function toDraft(n: NudgeValues): Draft {
  return {
    enabled: n.enabled,
    notify: String(n.notifyAfterMin),
    fullscreen: String(n.fullscreenAfterMin),
    allowed: Object.fromEntries(KINDS.map((k) => [k, listText(n.allowed[k] ?? [])])),
  }
}

/** FR-TIT-06/07: what counts as on-plan per block type, and when Tito speaks up. */
export function NudgeSettings() {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let active = true
    window.aos
      .invoke('shell:get-settings')
      .then((s: Settings) => {
        if (!active) return
        setDraft(toDraft(resolveNudges(s.nudges)))
        setLoadError(null)
      })
      .catch((e: unknown) => {
        if (active) setLoadError(messageOf(e))
      })
    return () => {
      active = false
    }
  }, [tick])

  const notify = draft ? parseMinutes(draft.notify) : undefined
  const fullscreen = draft ? parseMinutes(draft.fullscreen) : undefined

  function save(e: FormEvent): void {
    e.preventDefault()
    if (!draft || notify === undefined || fullscreen === undefined) return
    const allowed: Record<string, string[]> = {}
    for (const kind of KINDS) {
      const list = parseList(draft.allowed[kind] ?? '')
      if (list.length > 0) allowed[kind] = list
    }
    setBusy(true)
    setMessage(null)
    window.aos
      .invoke('shell:set-settings', { nudges: { enabled: draft.enabled, notifyAfterMin: notify, fullscreenAfterMin: fullscreen, allowed } })
      .then(() => setMessage({ text: 'Saved.', ok: true }))
      .catch((err: unknown) => setMessage({ text: messageOf(err), ok: false }))
      .finally(() => setBusy(false))
  }

  return (
    <section className="ti-nudges" aria-labelledby="ti-nudges-title">
      <h2 id="ti-nudges-title">Nudges</h2>
      <p className="ti-quiet">
        During a study or project block Tito can tell you when you drift. It never nudges during games, in full-screen apps, or when no block is running, and it never closes anything.
      </p>
      {loadError !== null ? (
        <ErrorState title="Nudge settings did not load." detail={loadError} onRetry={reload} />
      ) : draft === null ? (
        <div className="ti-loading" aria-busy="true">
          <Skeleton width="14rem" height="2.75rem" />
          <Skeleton width="20rem" height="2.75rem" />
        </div>
      ) : (
        <form className="ti-form" onSubmit={save}>
          <Switch label="Nudges on" checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} />
          <div className="ti-form-pair">
            <Field
              label="Notify after (minutes off-plan)"
              inputMode="numeric"
              value={draft.notify}
              error={notify === undefined ? 'Use a whole number from 1 to 240.' : null}
              onChange={(e) => setDraft({ ...draft, notify: e.target.value })}
            />
            <Field
              label="Full-screen reminder after (minutes more)"
              inputMode="numeric"
              value={draft.fullscreen}
              error={fullscreen === undefined ? 'Use a whole number from 1 to 240.' : null}
              onChange={(e) => setDraft({ ...draft, fullscreen: e.target.value })}
            />
          </div>
          <h3>Also allowed per block type</h3>
          <p className="ti-quiet">Program names, websites or title fragments, separated by commas. Study already allows PDF readers and Moodle; project allows editors and terminals.</p>
          <div className="ti-allowed">
            {KINDS.map((kind) => (
              <Field
                key={kind}
                label={`${kind.charAt(0).toUpperCase()}${kind.slice(1)} blocks`}
                value={draft.allowed[kind] ?? ''}
                placeholder="youtube, spotify"
                onChange={(e) => setDraft({ ...draft, allowed: { ...draft.allowed, [kind]: e.target.value } })}
              />
            ))}
          </div>
          <div className="ti-actions">
            <Button type="submit" variant="primary" busy={busy} disabled={notify === undefined || fullscreen === undefined}>
              Save nudges
            </Button>
            {message !== null ? (
              <p className={message.ok ? 'ti-quiet' : 'ti-error'} role={message.ok ? 'status' : 'alert'}>
                {message.text}
              </p>
            ) : null}
          </div>
        </form>
      )}
    </section>
  )
}
