import { useState, type FormEvent } from 'react'
import type { Block, Goal } from '../../shared/types'
import { Button, Field } from '../ui'
import { allDayTimes, daysLabel, dayCount, type DayRange } from './allDay'
import { AwayPicker } from './BlockEditor'
import { Modal } from './Dialogs'
import { isValidDate } from './dates'
import { CheckField, SelectField, TextAreaField } from './forms'
import type { BlockFields } from './recurrence'

export type AllDayKind = 'vacation' | 'event'

/** What the dialog opens on: a new entry for a day range, or an existing one (rename focuses and selects the name). */
export type AllDaySeed =
  | { mode: 'new'; kind: AllDayKind; range: DayRange }
  | { mode: 'edit'; block: Block; range: DayRange; notes: string; rename: boolean }

export interface VacationDialogProps {
  seed: AllDaySeed | null
  goals: Goal[]
  /** Existing task groups, offered in "Away from". */
  groups: string[]
  /** Timed blocks that fall inside a range, for the calm note. */
  timedIn: (range: DayRange) => number
  busy: boolean
  error: string | null
  onSave: (fields: BlockFields, notes: string, edit: Block | null) => void
  onDelete: (block: Block) => void
  onClose: () => void
}

/** The quick dialog for vacations and all-day entries: name, days, and whether it blocks planning. Enter saves, Esc cancels. */
export function VacationDialog(props: VacationDialogProps) {
  const { seed, onClose } = props
  return (
    <Modal open={seed !== null} onClose={onClose} labelledBy="allday-title">
      {seed ? <VacationForm key={seed.mode === 'edit' ? seed.block.id : `${seed.kind}-${seed.range.from}-${seed.range.to}`} {...props} seed={seed} /> : null}
    </Modal>
  )
}

function VacationForm({ seed, goals, groups, timedIn, busy, error, onSave, onDelete, onClose }: VacationDialogProps & { seed: AllDaySeed }) {
  const edit = seed.mode === 'edit' ? seed.block : null
  const kind: AllDayKind = seed.mode === 'new' ? seed.kind : edit?.free === true ? 'event' : 'vacation'
  const placeholder = kind === 'vacation' ? 'Vacation' : 'All-day event'
  const [title, setTitle] = useState(edit?.title ?? '')
  const [from, setFrom] = useState(seed.range.from)
  const [to, setTo] = useState(seed.range.to)
  const [location, setLocation] = useState(edit?.location ?? '')
  const [notes, setNotes] = useState(seed.mode === 'edit' ? seed.notes : '')
  const [goal, setGoal] = useState(edit?.goal ?? '')
  const [away, setAway] = useState<string[]>(edit?.awayFrom ?? [])
  const [extraGroups, setExtraGroups] = useState<string[]>([])
  const [blocks, setBlocks] = useState(edit ? edit.free !== true : kind === 'vacation')
  const [problem, setProblem] = useState<string | null>(null)

  const valid = isValidDate(from) && isValidDate(to) && to >= from
  const covered = valid ? timedIn({ from, to }) : 0

  function submit(e: FormEvent): void {
    e.preventDefault()
    if (!valid) return setProblem(isValidDate(from) && isValidDate(to) ? 'The last day must not be before the first.' : 'Set both dates.')
    const fields: BlockFields = {
      title: title.trim() === '' ? placeholder : title.trim(),
      kind: 'other',
      outdoor: false,
      status: 'planned',
      ...allDayTimes({ from, to }),
      allDay: true,
    }
    if (!blocks) fields.free = true
    if (goal !== '') fields.goal = goal
    if (location.trim() !== '') fields.location = location.trim()
    if (away.length > 0) fields.awayFrom = away
    setProblem(null)
    onSave(fields, notes, edit)
  }

  const shown = problem ?? error
  const rename = seed.mode === 'edit' && seed.rename

  return (
    <form className="editor oz-allday" onSubmit={submit} aria-labelledby="allday-title">
      <h2 id="allday-title">{edit ? (kind === 'vacation' ? 'Edit vacation' : 'Edit all-day event') : kind === 'vacation' ? 'Add vacation' : 'Add all-day event'}</h2>
      <Field
        label="Name"
        value={title}
        placeholder={placeholder}
        onChange={(e) => setTitle(e.target.value)}
        onFocus={rename ? (e) => e.currentTarget.select() : undefined}
        autoFocus
      />
      <div className="editor-row">
        <Field label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        <Field label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
      </div>
      {valid ? <p className="editor-note num">{daysLabel(dayCount({ from, to }))}</p> : null}
      {covered > 0 ? (
        <p className="editor-note" role="status">
          {`${covered} ${covered === 1 ? 'block falls' : 'blocks fall'} in these days; ${covered === 1 ? 'it stays' : 'they stay'} as ${covered === 1 ? 'it is' : 'they are'}.`}
        </p>
      ) : null}
      <CheckField label="Blocks planning" checked={blocks} onChange={setBlocks} />
      <details className="editor-more" open={Boolean(edit?.location || edit?.goal || edit?.awayFrom?.length || (seed.mode === 'edit' && seed.notes))}>
        <summary>Location, goal, notes and more</summary>
        <div className="editor">
      <Field label="Location" value={location} onChange={(e) => setLocation(e.target.value)} />
      <SelectField label="Goal" value={goal} options={[{ value: '', label: 'No goal' }, ...goals.map((g) => ({ value: g.id, label: g.title }))]} onChange={setGoal} />
      <AwayPicker
        groups={[...groups, ...away, ...extraGroups].filter((g, i, all) => all.findIndex((o) => o.toLowerCase() === g.toLowerCase()) === i)}
        away={away}
        onToggle={(group) => setAway((list) => (list.some((g) => g.toLowerCase() === group.toLowerCase()) ? list.filter((g) => g.toLowerCase() !== group.toLowerCase()) : [...list, group]))}
        onAdd={(group) => {
          setExtraGroups((list) => [...list, group])
          setAway((list) => (list.some((g) => g.toLowerCase() === group.toLowerCase()) ? list : [...list, group]))
        }}
      />
      <TextAreaField label="Notes" value={notes} onChange={setNotes} rows={3} />
        </div>
      </details>
      {shown ? (
        <p className="field-error" role="alert">
          {shown}
        </p>
      ) : null}
      <div className="scope-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Save
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        {edit ? (
          <Button variant="quiet" onClick={() => onDelete(edit)}>
            Delete
          </Button>
        ) : null}
      </div>
    </form>
  )
}
