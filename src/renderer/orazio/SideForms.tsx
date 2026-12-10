import { useRef, useState, type FormEvent } from 'react'
import type { EntityFile, Goal, Milestone } from '../../shared/types'
import { Button, Field } from '../ui'
import { baseFields, deleteEntity, errorMessage, writeEntity } from './data'
import { formatTime, parseClock } from './dates'
import { SelectField, TextAreaField, TimeField } from './forms'

/** Milestones carry an optional time of day as an extra frontmatter key; the shared schema has date only. */
export type TimedMilestone = Milestone & { time?: string }

export interface MilestoneFormProps {
  existing: EntityFile<Milestone> | null
  goals: Goal[]
  defaultDate: string
  onClose: () => void
}

export function MilestoneForm({ existing, goals, defaultDate, onClose }: MilestoneFormProps) {
  const current = existing?.frontmatter as TimedMilestone | undefined
  const [title, setTitle] = useState(current?.title ?? '')
  const [date, setDate] = useState(current?.date ?? defaultDate)
  const [time, setTime] = useState(current?.time ?? '')
  const [goal, setGoal] = useState(current?.goal ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (time !== '' && Number.isNaN(parseClock(time))) return setError('Write the time like 9:30, or leave it empty.')
    if (title.trim() === '') return setError('Give the milestone a title.')
    if (date === '') return setError('Pick a date.')
    setBusy(true)
    setError(null)
    try {
      const next: TimedMilestone = { ...(current ?? { ...baseFields(), type: 'milestone' as const }), title: title.trim(), date }
      if (goal !== '') next.goal = goal
      else delete next.goal
      if (time !== '') next.time = formatTime(parseClock(time))
      else delete next.time
      await writeEntity(next, existing?.body ?? '', existing?.path)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function remove(): Promise<void> {
    if (!current) return
    setBusy(true)
    try {
      await deleteEntity('milestone', current.id)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form className="editor" onSubmit={(e) => void submit(e)} aria-labelledby="milestone-title">
      <h2 id="milestone-title">{existing ? 'Edit milestone' : 'New milestone'}</h2>
      <Field label="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
      <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      <TimeField label="Time" value={time} onChange={setTime} hint="Optional, 24-hour." />
      <SelectField
        label="Goal"
        value={goal}
        options={[{ value: '', label: 'No goal' }, ...goals.map((g) => ({ value: g.id, label: g.title }))]}
        onChange={setGoal}
      />
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="editor-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Save
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        {existing ? (
          <Button variant="quiet" onClick={() => void remove()}>
            Delete
          </Button>
        ) : null}
      </div>
    </form>
  )
}

export interface FeedbackFormProps {
  /** `schedule` for the whole schedule, or a real block id. */
  target: string
  /** What the feedback is about, in words. */
  about: string
  onClose: () => void
}

/** Short private note on a block or on the schedule (FR-ORA-11); saved as a `feedback` entity. */
export function FeedbackForm({ target, about, onClose }: FeedbackFormProps) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (text.trim() === '') return setError('Write a few words first.')
    setBusy(true)
    setError(null)
    try {
      await writeEntity({ ...baseFields(), type: 'feedback', target, text: text.trim(), private: true })
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err))
    }
    setBusy(false)
  }

  if (saved) {
    return (
      <div className="editor" role="status">
        <h2>Feedback saved</h2>
        <p>It stays private on this computer.</p>
        <div className="editor-actions">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    )
  }

  return (
    <form className="editor" onSubmit={(e) => void submit(e)} aria-labelledby="feedback-title">
      <h2 id="feedback-title">Feedback</h2>
      <p className="editor-note">{`About ${about}. Saved privately; it is never sent anywhere.`}</p>
      <TextAreaField label="What would you change?" value={text} onChange={setText} autoFocus />
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="editor-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Save feedback
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

type ImportState =
  | { kind: 'idle' }
  | { kind: 'busy'; name: string }
  | { kind: 'done'; name: string; created: number; updated: number; cancelled: number; conflicts: number; skipped: number }
  | { kind: 'error'; message: string }

/** CIS timetable import (FR-ORA-20/21): pick an .ics file, send its text to main, show what changed. */
export function ImportCis({ onClose }: { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<ImportState>({ kind: 'idle' })

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return
    setState({ kind: 'busy', name: file.name })
    try {
      const text = await file.text()
      const result = await window.aos.invoke('calendar:import-cis', { text })
      setState({ kind: 'done', name: file.name, ...result })
    } catch (err) {
      setState({ kind: 'error', message: errorMessage(err) })
    }
    if (input.current) input.current.value = ''
  }

  return (
    <div className="editor" aria-labelledby="import-title">
      <h2 id="import-title">Import CIS timetable</h2>
      <p className="editor-note">
        Choose the .ics file exported from CIS. Blocks you edited by hand keep your changes; cancelled lectures are marked cancelled.
      </p>
      <input
        ref={input}
        type="file"
        accept=".ics,text/calendar"
        className="visually-hidden"
        tabIndex={-1}
        aria-label="CIS timetable file"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <div className="editor-actions">
        <Button variant="secondary" busy={state.kind === 'busy'} onClick={() => input.current?.click()}>
          Choose .ics file
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
      {state.kind === 'busy' ? <p role="status">{`Importing ${state.name}`}</p> : null}
      {state.kind === 'error' ? (
        <p className="field-error" role="alert">
          {`Import failed: ${state.message}`}
        </p>
      ) : null}
      {state.kind === 'done' ? (
        <div role="status" className="import-result">
          <p>{`Imported ${state.name}.`}</p>
          <table className="import-table">
            <tbody>
              <tr>
                <th scope="row">Created</th>
                <td className="num">{state.created}</td>
              </tr>
              <tr>
                <th scope="row">Updated</th>
                <td className="num">{state.updated}</td>
              </tr>
              <tr>
                <th scope="row">Cancelled</th>
                <td className="num">{state.cancelled}</td>
              </tr>
              <tr>
                <th scope="row">Skipped</th>
                <td className="num">{state.skipped}</td>
              </tr>
              <tr>
                <th scope="row">Conflicts</th>
                <td className="num">{state.conflicts}</td>
              </tr>
            </tbody>
          </table>
          {state.conflicts > 0 ? <p className="editor-note">A conflict means CIS changed a block you had also edited; your edit was kept.</p> : null}
        </div>
      ) : null}
    </div>
  )
}
