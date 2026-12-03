import { useEffect, useId, useState, type FormEvent } from 'react'
import type { WatchStatus } from '../../main/watch/types'
import { WATCH_BODY_PARTS, type Settings as SettingsEntity, type WatchBodyPart, type Workout } from '../../shared/types'
import { Button, Field, Skeleton } from '../ui'
import './watch.css'

type WatchSettings = NonNullable<SettingsEntity['watch']>
const EMPTY: WatchSettings = { ntfyUrl: '', ntfyTopic: '', bodyParts: {} }

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Exercise names from lifting work sets plus the saved list, first spelling wins, sorted. */
function exerciseNames(workouts: Workout[], bodyParts: Record<string, string>): string[] {
  const seen = new Map<string, string>()
  for (const name of Object.keys(bodyParts)) seen.set(name.toLowerCase(), name)
  for (const w of workouts) {
    if (w.sport !== 'lifting') continue
    for (const s of w.sets) if (s.warmup !== true && !seen.has(s.exercise.trim().toLowerCase())) seen.set(s.exercise.trim().toLowerCase(), s.exercise.trim())
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

/** Settings, Watch (P9): access key (shown once), ntfy focus pushes, exercise -> body part for the gym screen. */
export function Watch({ settings, onSettings }: { settings: SettingsEntity; onSettings: (s: SettingsEntity) => void }) {
  const watch = settings.watch ?? EMPTY
  const uid = useId()
  const [status, setStatus] = useState<WatchStatus | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [url, setUrl] = useState(watch.ntfyUrl)
  const [topic, setTopic] = useState(watch.ntfyTopic)
  const [workouts, setWorkouts] = useState<Workout[]>([])
  const [entry, setEntry] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos
      .invoke('watch:status')
      .then((s) => active && setStatus(s))
      .catch((e: unknown) => active && setError(message(e)))
    window.aos
      .invoke('data:list', { type: 'workout' })
      .then((files) => active && setWorkouts(files.map((f) => f.frontmatter as Workout)))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  async function run(name: string, task: () => Promise<void>): Promise<void> {
    setBusy(name)
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(null)
    }
  }

  const save = (name: string, next: WatchSettings): Promise<void> =>
    run(name, async () => onSettings(await window.aos.invoke('shell:set-settings', { watch: next })))

  const newKey = (): Promise<void> =>
    run('key', async () => {
      const made = await window.aos.invoke('watch:new-key')
      setKey(made.key)
      setStatus(made.status)
      setCopied(false)
    })

  function addExercise(e: FormEvent): void {
    e.preventDefault()
    const name = entry.trim()
    if (name === '') return
    setEntry('')
    if (names.some((n) => n.toLowerCase() === name.toLowerCase())) return
    void save('parts', { ...watch, bodyParts: { ...watch.bodyParts, [name]: 'Other' } })
  }

  const names = exerciseNames(workouts, watch.bodyParts)
  const partOf = (name: string): WatchBodyPart => {
    const found = Object.entries(watch.bodyParts).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1]
    return found ?? 'Other'
  }
  const ntfyChanged = url.trim() !== watch.ntfyUrl || topic.trim() !== watch.ntfyTopic

  return (
    <section className="settings-group watch-group" aria-labelledby="watch-title">
      <h2 id="watch-title">Watch</h2>
      <p className="settings-note">The Garmin watch reads today and the gym list from this PC and uploads workouts. It answers only on this PC; Tailscale serve passes the watch through.</p>

      <h3 className="watch-sub">Access key</h3>
      {status === null ? (
        error === null ? <Skeleton width="20rem" height="2.75rem" /> : null
      ) : (
        <>
          {status.error !== null ? (
            <p className="watch-error" role="alert">
              {status.error}
            </p>
          ) : null}
          {key !== null ? (
            <>
              <p className="watch-key" aria-label="Watch access key">
                {key}
              </p>
              <p className="settings-note">Copy it into the watch settings now. It is not shown again; a new key replaces it.</p>
              <Button
                onClick={() =>
                  void navigator.clipboard.writeText(key).then(
                    () => setCopied(true),
                    () => undefined,
                  )
                }
              >
                <span aria-live="polite">{copied ? 'Copied' : 'Copy key'}</span>
              </Button>
            </>
          ) : (
            <p className="settings-note">{status.hasKey ? 'A key is set. Make a new one if the watch lost it; the old one stops working.' : 'No key yet. The watch gets no answer until you make one.'}</p>
          )}
          <Button variant={status.hasKey ? 'quiet' : 'secondary'} busy={busy === 'key'} onClick={() => void newKey()}>
            {status.hasKey ? 'New key' : 'Make key'}
          </Button>
        </>
      )}

      <form
        className="watch-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save('ntfy', { ...watch, ntfyUrl: url.trim(), ntfyTopic: topic.trim() })
        }}
      >
        <h3 className="watch-sub">Focus pushes</h3>
        <Field label="ntfy address" hint="Leave empty to turn focus pushes off." placeholder="http://127.0.0.1:8090" value={url} onChange={(e) => setUrl(e.target.value)} />
        <Field label="ntfy topic" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <Button type="submit" busy={busy === 'ntfy'} disabled={!ntfyChanged}>
          Save pushes
        </Button>
      </form>

      <h3 className="watch-sub">Body parts</h3>
      <p className="settings-note">Groups exercises on the watch's gym screen. Anything not listed goes under Other.</p>
      {names.length === 0 ? (
        <p className="settings-note">No exercises yet. Log a lifting workout or add one below.</p>
      ) : (
        <ul className="watch-parts">
          {names.map((name, i) => (
            <li key={name} className="watch-part">
              <label className="watch-part-name" htmlFor={`${uid}-part-${i}`}>
                {name}
              </label>
              <select
                id={`${uid}-part-${i}`}
                className="field-input watch-select"
                value={partOf(name)}
                disabled={busy === 'parts'}
                onChange={(e) => void save('parts', { ...watch, bodyParts: { ...watch.bodyParts, [name]: e.target.value as WatchBodyPart } })}
              >
                {WATCH_BODY_PARTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
      <form className="watch-form" onSubmit={addExercise}>
        <Field label="Add an exercise" value={entry} onChange={(e) => setEntry(e.target.value)} />
        <Button type="submit" disabled={entry.trim() === '' || busy === 'parts'}>
          Add
        </Button>
      </form>

      {error !== null ? (
        <p className="watch-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
