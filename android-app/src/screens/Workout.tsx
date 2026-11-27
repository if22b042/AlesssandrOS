import { useState, type FormEvent } from 'react'
import { QueueFullError, submitOrQueue } from '../lib/queue'
import { buildWorkout, type SetRow } from '../lib/workout'
import { useApp } from '../state'
import { Button, Field, Note, Segmented } from '../ui'

const emptySet = (): SetRow => ({ exercise: '', reps: '', weightKg: '' })

export function Workout() {
  const { client, queue, bump, tick } = useApp()
  void tick
  const [sport, setSport] = useState<'lifting' | 'running'>('lifting')
  const [title, setTitle] = useState('')
  const [sets, setSets] = useState<SetRow[]>([emptySet()])
  const [distanceKm, setDistanceKm] = useState('')
  const [duration, setDuration] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  function patchSet(i: number, patch: Partial<SetRow>): void {
    setSets((rows) => rows.map((r, n) => (n === i ? { ...r, ...patch } : r)))
  }

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    const built = buildWorkout(sport === 'lifting' ? { sport, title, sets } : { sport, title, distanceKm, duration }, new Date())
    if (!built.ok) {
      setMessage({ text: built.message, ok: false })
      return
    }
    setBusy(true)
    try {
      const out = await submitOrQueue(queue, client, 'workout', built.payload.title, built.payload)
      setMessage({ text: out.queued ? 'Saved on the phone. It goes to the PC when the PC is on.' : out.result.message, ok: out.queued || out.result.ok })
      if (out.queued || out.result.ok) {
        setTitle('')
        setSets([emptySet()])
        setDistanceKm('')
        setDuration('')
      }
    } catch (err) {
      setMessage({ text: err instanceof QueueFullError ? err.message : 'Could not save that.', ok: false })
    } finally {
      setBusy(false)
      bump()
    }
  }

  return (
    <section className="screen">
      <h1>Log workout</h1>
      <form className="stack" onSubmit={(e) => void save(e)}>
        <Segmented<'lifting' | 'running'>
          label="Sport"
          value={sport}
          options={[
            { value: 'lifting', label: 'Lifting' },
            { value: 'running', label: 'Running' },
          ]}
          onChange={setSport}
        />
        <Field id="workout-title" label="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />

        {sport === 'lifting' ? (
          <div className="stack">
            {sets.map((row, i) => (
              <fieldset key={i} className="set">
                <legend>Set {i + 1}</legend>
                <Field id={`ex-${i}`} label="Exercise" value={row.exercise} onChange={(e) => patchSet(i, { exercise: e.target.value })} />
                <div className="two">
                  <Field id={`reps-${i}`} label="Reps" inputMode="numeric" value={row.reps} onChange={(e) => patchSet(i, { reps: e.target.value })} />
                  <Field id={`kg-${i}`} label="Weight kg" inputMode="decimal" value={row.weightKg} onChange={(e) => patchSet(i, { weightKg: e.target.value })} hint="Empty is bodyweight" />
                </div>
              </fieldset>
            ))}
            <div className="row">
              <Button onClick={() => setSets((rows) => [...rows, { ...(rows[rows.length - 1] ?? emptySet()), reps: '' }])}>Add set</Button>
              {sets.length > 1 ? (
                <Button variant="quiet" onClick={() => setSets((rows) => rows.slice(0, -1))}>
                  Remove last
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="two">
            <Field id="run-km" label="Distance km" inputMode="decimal" value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} />
            <Field id="run-time" label="Time" value={duration} onChange={(e) => setDuration(e.target.value)} hint="Minutes, or min:sec" inputMode="text" />
          </div>
        )}

        <Button type="submit" variant="primary" busy={busy}>
          Save workout
        </Button>
      </form>
      {message ? <Note tone={message.ok ? 'muted' : 'error'}>{message.text}</Note> : null}
    </section>
  )
}
