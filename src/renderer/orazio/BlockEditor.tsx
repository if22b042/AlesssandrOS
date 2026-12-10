import { useEffect, useState, type FormEvent } from 'react'
import { concreteBlocks } from '../../shared/rituals'
import { firstWeeklyDate } from '../../shared/time'
import type { Block, Goal, RecurrenceRule } from '../../shared/types'
import { Button, Field } from '../ui'
import { dateOf, formatTime, minutesOf, parseClock } from './dates'
import { editedTimes, endMinutes, type Times } from './drag'
import { CheckField, clockText, SelectField, TextAreaField, TimeField } from './forms'
import { durationLabel, KIND_LABELS, STATUS_OPTIONS, weekdayShortName } from './format'
import { overlapping } from './layout'
import type { BlockFields } from './recurrence'

export interface EditorSeed {
  /** The block as shown, or null for a new one. */
  target: Block | null
  fields: BlockFields
  notes: string
  /** Typed text carried over from a draft that was left: not saved yet. */
  unsaved?: boolean
}

export interface Pending {
  fields: BlockFields
  notes: string
}

export interface BlockEditorProps {
  /** Hands over a reader of the unsaved input, so that clicking elsewhere never throws it away. */
  onPending?: (read: (() => Pending | null) | null) => void
  seed: EditorSeed
  goals: Goal[]
  /** Every block (series included), to point out overlaps with the time being edited. */
  blocks: Block[]
  /** Existing task groups, offered in "I am away from" (FR-ORA-21). */
  groups: string[]
  busy: boolean
  error: string | null
  onSave: (fields: BlockFields, notes: string) => void
  onCancel: () => void
  onDelete?: () => void
  onFeedback?: () => void
  /** Reports the times being edited so the grid can draw the draft. */
  onDraft?: (times: Times | null) => void
}

type Repeat = 'none' | 'daily' | 'weekly' | 'interval'

const REPEAT_OPTIONS = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Every week' },
  { value: 'interval', label: 'Every few days' },
]

const KIND_OPTIONS = (Object.keys(KIND_LABELS) as Block['kind'][]).map((value) => ({ value, label: KIND_LABELS[value] }))

const LENGTHS = [30, 60, 90, 120]

function repeatOf(rule: RecurrenceRule | undefined): Repeat {
  if (!rule) return 'none'
  return rule.freq
}

export function BlockEditor({ onPending, seed, goals, blocks, groups, busy, error, onSave, onCancel, onDelete, onFeedback, onDraft }: BlockEditorProps) {
  const { fields, target } = seed
  const startDate = dateOf(fields.start)
  const [title, setTitle] = useState(fields.title)
  const [kind, setKind] = useState<string>(fields.kind)
  const [goal, setGoal] = useState(fields.goal ?? '')
  const [date, setDate] = useState(startDate)
  const [start, setStart] = useState(formatTime(minutesOf(fields.start)))
  const [end, setEnd] = useState(clockText(endMinutes(fields.start, fields.end)))
  const [location, setLocation] = useState(fields.location ?? '')
  const [outdoor, setOutdoor] = useState(fields.outdoor)
  const [status, setStatus] = useState<string>(fields.status)
  const [notes, setNotes] = useState(seed.notes)
  const [repeat, setRepeat] = useState<Repeat>(repeatOf(fields.recurrence))
  const [interval, setInterval] = useState(String(fields.recurrence?.interval ?? 1))
  const [weekdays, setWeekdays] = useState<number[]>(fields.recurrence?.byWeekday ?? [((new Date(`${startDate}T12:00:00Z`).getUTCDay() + 6) % 7) + 1])
  const [until, setUntil] = useState(fields.recurrence?.until ?? '')
  const [away, setAway] = useState<string[]>(fields.awayFrom ?? [])
  const [extraGroups, setExtraGroups] = useState<string[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  const startMin = parseClock(start)
  const endMin = parseClock(end)
  const times = date === '' || Number.isNaN(startMin) || Number.isNaN(endMin) ? null : editedTimes(fields, date, startMin, endMin)
  const from = times?.start
  const to = times?.end
  const minutes = from !== undefined && to !== undefined ? (Date.parse(to) - Date.parse(from)) / 60_000 : null
  const nextDay = from !== undefined && to !== undefined && dateOf(Date.parse(to) - 1000) !== dateOf(from)

  const overlaps = from === undefined || to === undefined ? [] : overlapping(concreteBlocks(blocks, dateOf(from), dateOf(to)), Date.parse(from), Date.parse(to), target?.id)

  useEffect(() => {
    onDraft?.(from !== undefined && to !== undefined ? { start: from, end: to } : null)
  }, [onDraft, from, to])

  useEffect(() => () => onDraft?.(null), [onDraft])

  /** Moving the start keeps the length. */
  function moveStart(value: string): void {
    setStart(value)
    const next = parseClock(value)
    if (Number.isNaN(next) || minutes === null || minutes >= 1440 || !/^\d{1,2}[:.]?\d{2}$/.test(value)) return
    const to = next + minutes
    setEnd(clockText(to > 1440 ? to - 1440 : to))
  }

  function toggleWeekday(day: number): void {
    setWeekdays((list) => (list.includes(day) ? list.filter((d) => d !== day) : [...list, day].sort((a, b) => a - b)))
  }

  function toggleAway(group: string): void {
    setAway((list) => (list.some((g) => g.toLowerCase() === group.toLowerCase()) ? list.filter((g) => g.toLowerCase() !== group.toLowerCase()) : [...list, group]))
  }

  const isSeries = target?.seriesId !== undefined
  // Open from the start when the block already uses one of these; fixed so typing never folds it shut.
  const [moreInUse] = useState(Boolean(fields.recurrence || fields.awayFrom?.length || fields.location || fields.outdoor || seed.notes))
  // A new weekly series starts on its first chosen weekday; otherwise its first week shows nothing.
  const firstDate = repeat === 'weekly' && !isSeries && date !== '' ? firstWeeklyDate(date, weekdays) : date
  const firstDateHint =
    firstDate !== date
      ? `Not one of the chosen days: the first time is ${new Date(`${firstDate}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}.`
      : undefined

  /** The block as typed, or the reason it cannot be saved. */
  function build(): Pending | string {
    if (date === '' || Number.isNaN(startMin) || Number.isNaN(endMin)) return ('Set a date, a start and an end.')
    const saved = editedTimes(fields, firstDate, startMin, endMin)
    if (!saved) return ('The start and the end are the same.')
    const every = Math.max(1, Math.floor(Number(interval)) || 1)
    if (repeat === 'weekly' && weekdays.length === 0) return ('Pick at least one weekday.')

    const next: BlockFields = {
      title: title.trim() || (kind === 'other' ? 'Block' : KIND_LABELS[kind as Block['kind']]),
      kind: kind as Block['kind'],
      ...saved,
      outdoor,
      status: status as Block['status'],
    }
    if (goal !== '') next.goal = goal
    if (location.trim() !== '') next.location = location.trim()
    if (repeat !== 'none') {
      const rule: RecurrenceRule = {
        freq: repeat,
        interval: repeat === 'daily' ? 1 : every,
        exceptions: fields.recurrence?.exceptions ?? [],
      }
      if (repeat === 'weekly') rule.byWeekday = weekdays
      if (until !== '') rule.until = until
      next.recurrence = rule
    }
    if (away.length > 0) next.awayFrom = away
    return { fields: next, notes }
  }

  const snapshot = JSON.stringify([title, kind, goal, date, start, end, location, outdoor, status, notes, repeat, interval, weekdays, until, away])
  const [initial] = useState(snapshot)
  useEffect(() => {
    onPending?.(() => {
      // A new draft is worth keeping once something was written in it.
      const touched = seed.unsaved === true || snapshot !== initial
      const worth = target ? touched : title.trim() !== '' && touched
      const built = worth ? build() : null
      // A half-typed time cannot be saved, but the words around it still can.
      if (typeof built === 'string') return { fields: { ...seed.fields, title: title.trim() || seed.fields.title }, notes }
      return built
    })
    return () => onPending?.(null)
  })

  function submit(e: FormEvent): void {
    e.preventDefault()
    const built = build()
    if (typeof built === 'string') return setProblem(built)
    setProblem(null)
    onSave(built.fields, built.notes)
  }

  const shown = problem ?? error

  return (
    <form className="editor" onSubmit={submit} aria-labelledby="editor-title">
      <h2 id="editor-title">{target ? 'Edit block' : 'New block'}</h2>
      <Field label="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={target === null} placeholder="What is it?" />
      <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required {...(firstDateHint ? { hint: firstDateHint } : {})} />
      <div className="editor-row">
        <TimeField label="Start" value={start} onChange={moveStart} />
        <TimeField label="End" value={end} onChange={setEnd} />
      </div>
      <div className="editor-lengths" role="group" aria-label="Length">
        {LENGTHS.map((length) => (
          <button key={length} type="button" className="oz-chip" aria-pressed={minutes === length} disabled={Number.isNaN(startMin)} onClick={() => setEnd(clockText(startMin + length > 1440 ? startMin + length - 1440 : startMin + length))}>
            {durationLabel(length)}
          </button>
        ))}
      </div>
      <p className="editor-note" role="status">
        {minutes === null ? 'Times are 24-hour, such as 9:30 or 21:00.' : `${durationLabel(minutes)}${nextDay ? ', ends the next day' : ''}`}
        {overlaps[0] ? `. Overlaps “${overlaps[0].title}” ${formatTime(minutesOf(overlaps[0].start))}–${formatTime(minutesOf(overlaps[0].end))}${overlaps.length > 1 ? ` and ${overlaps.length - 1} more` : ''}` : ''}
      </p>
      <div className="editor-row">
        <SelectField label="Kind" value={kind} options={KIND_OPTIONS} onChange={setKind} />
        <SelectField
          label="Goal"
          value={goal}
          options={[{ value: '', label: 'No goal' }, ...goals.map((g) => ({ value: g.id, label: g.title }))]}
          onChange={setGoal}
        />
      </div>
      {target ? <SelectField label="Status" value={status} options={STATUS_OPTIONS} onChange={setStatus} /> : null}
      <details className="editor-more" open={moreInUse}>
        <summary>Repeat, location, notes and more</summary>
        <div className="editor">
      <SelectField
        label="Repeat"
        value={repeat}
        options={REPEAT_OPTIONS}
        onChange={(v) => setRepeat(v as Repeat)}
        {...(isSeries ? { hint: 'Changing the repeat applies to the whole series.' } : {})}
      />
      {repeat === 'weekly' || repeat === 'interval' ? (
        <Field
          label={repeat === 'weekly' ? 'Every how many weeks' : 'Every how many days'}
          type="number"
          min={1}
          value={interval}
          onChange={(e) => setInterval(e.target.value)}
        />
      ) : null}
      {repeat === 'weekly' ? (
        <fieldset className="editor-days">
          <legend className="field-label">On these days</legend>
          {[1, 2, 3, 4, 5, 6, 7].map((day) => (
            <CheckField key={day} label={weekdayShortName(day)} checked={weekdays.includes(day)} onChange={() => toggleWeekday(day)} />
          ))}
        </fieldset>
      ) : null}
      {repeat !== 'none' ? <Field label="Repeat until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} hint="Leave empty to repeat without an end." /> : null}
      <AwayPicker
        groups={[...groups, ...away, ...extraGroups].filter((g, i, all) => all.findIndex((o) => o.toLowerCase() === g.toLowerCase()) === i)}
        away={away}
        onToggle={toggleAway}
        onAdd={(group) => {
          setExtraGroups((list) => [...list, group])
          setAway((list) => (list.some((g) => g.toLowerCase() === group.toLowerCase()) ? list : [...list, group]))
        }}
      />
      <Field label="Location" value={location} onChange={(e) => setLocation(e.target.value)} />
      <CheckField label="Outdoors" checked={outdoor} onChange={setOutdoor} />
          <TextAreaField label="Notes" value={notes} onChange={setNotes} />
        </div>
      </details>
      {shown ? (
        <p className="field-error" role="alert">
          {shown}
        </p>
      ) : null}
      <div className="editor-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Save
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
        {onFeedback ? (
          <Button variant="quiet" onClick={onFeedback}>
            Feedback
          </Button>
        ) : null}
        {onDelete ? (
          <Button variant="quiet" onClick={onDelete}>
            Delete
          </Button>
        ) : null}
      </div>
    </form>
  )
}

export function AwayPicker({ groups, away, onToggle, onAdd }: { groups: string[]; away: string[]; onToggle: (group: string) => void; onAdd: (group: string) => void }) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')

  function add(): void {
    const group = name.trim()
    if (group !== '') onAdd(group)
    setName('')
    setAdding(false)
  }

  return (
    <fieldset className="oz-away">
      <legend className="field-label">I am away from</legend>
      <div className="oz-chips">
        {groups.map((group) => {
          const on = away.some((g) => g.toLowerCase() === group.toLowerCase())
          return (
            <button key={group} type="button" className="oz-chip" aria-pressed={on} onClick={() => onToggle(group)}>
              {group}
            </button>
          )
        })}
        {adding ? null : (
          <button type="button" className="oz-chip oz-chip-add" onClick={() => setAdding(true)}>
            + group
          </button>
        )}
      </div>
      {adding ? (
        <div className="oz-chip-new">
          <Field
            label="New group"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add()
              }
            }}
            autoFocus
          />
          <Button variant="secondary" onClick={add}>
            Add group
          </Button>
        </div>
      ) : null}
      <p className="field-hint">{away.length === 0 ? 'Tasks of the groups you pick freeze while this block runs.' : `Tasks of ${away.join(', ')} freeze while this block runs.`}</p>
    </fieldset>
  )
}
