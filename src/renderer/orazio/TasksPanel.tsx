import { useMemo, useState, type FormEvent, type PointerEvent } from 'react'
import { groupLabel, groupsOf, NO_GROUP, taskStatus, type TaskStatus } from '../../shared/tasks'
import type { Block, EntityFile, RecurringTask } from '../../shared/types'
import type { Entities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Field, Skeleton } from '../ui'
import { openContextMenu } from '../ui/contextMenu'
import { baseFields, deleteEntity, errorMessage, writeEntity } from './data'
import { nowIso, parseTime } from './dates'
import { SelectField } from './forms'
import { statusText, taskMinutes } from './tasks'

export interface TasksPanelProps {
  tasks: Entities<'recurring-task'>
  /** Every block, for away time (FR-ORA-21). */
  blocks: Block[]
  today: string
  /** False when the grid is not on screen (month and year views): dragging has nowhere to land. */
  dragEnabled: boolean
  draggingId: string | null
  onDragStart: (task: RecurringTask, e: PointerEvent) => void
  /** Keyboard alternative to the drag; resolves to a refusal note, or null when the block was created. */
  onSchedule: (task: RecurringTask, date: string, startMin: number) => Promise<string | null>
}

interface Row {
  file: EntityFile<RecurringTask>
  status: TaskStatus
}

function FormError({ message }: { message: string | null }) {
  return message ? (
    <p className="field-error" role="alert">
      {message}
    </p>
  ) : null
}

const interval = (t: RecurringTask): string => `Every ${t.interval.n} ${t.interval.n === 1 ? t.interval.unit.slice(0, -1) : t.interval.unit}`

export function TasksPanel(props: TasksPanelProps) {
  const { tasks, blocks, today, dragEnabled, draggingId, onDragStart, onSchedule } = props
  const now = useNow(60_000)
  const [editing, setEditing] = useState<EntityFile<RecurringTask> | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [resetting, setResetting] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [scheduling, setScheduling] = useState<string | null>(null)

  const { groups, byGroup } = useMemo(() => {
    const list = tasks.items.map((f) => f.frontmatter)
    const names = groupsOf(list)
    const map = new Map<string, Row[]>(names.map((g) => [g, []]))
    const stamp = nowIso(now)
    for (const file of tasks.items) {
      map.get(groupLabel(file.frontmatter, names))?.push({ file, status: taskStatus(file.frontmatter, blocks, stamp) })
    }
    for (const rows of map.values()) rows.sort((a, b) => Date.parse(a.status.due) - Date.parse(b.status.due))
    return { groups: names, byGroup: map }
  }, [tasks.items, blocks, now])

  async function reset(file: EntityFile<RecurringTask>): Promise<void> {
    setResetting(file.frontmatter.id)
    setError(null)
    try {
      await writeEntity({ ...file.frontmatter, lastReset: nowIso() }, file.body, file.path)
    } catch (err) {
      setError(errorMessage(err))
    }
    setResetting(null)
  }

  function toggle(group: string): void {
    setCollapsed((set) => {
      const next = new Set(set)
      if (!next.delete(group)) next.add(group)
      return next
    })
  }

  if (editing !== null) {
    return (
      <TaskForm
        key={editing === 'new' ? 'new' : editing.frontmatter.id}
        existing={editing === 'new' ? null : editing}
        groups={groups.filter((g) => g !== NO_GROUP)}
        onClose={() => setEditing(null)}
      />
    )
  }

  return (
    <section className="panel" aria-labelledby="tasks-title">
      <header className="panel-head">
        <h2 id="tasks-title">Recurring tasks</h2>
        <Button variant="secondary" onClick={() => setEditing('new')}>
          New task
        </Button>
      </header>
      {tasks.state === 'loading' ? (
        <div className="panel-skeleton">
          <Skeleton height="2.5rem" />
          <Skeleton height="2.5rem" />
        </div>
      ) : null}
      {tasks.state === 'error' ? <ErrorState title="Tasks could not be loaded." detail={tasks.error} onRetry={tasks.reload} /> : null}
      {tasks.state === 'empty' ? <EmptyState title="Chores that come back, such as plants or bed sheets, count down here." actionLabel="Add a task" onAction={() => setEditing('new')} /> : null}
      <FormError message={error} />
      {tasks.state === 'full' ? (
        <>
          <p className="field-hint">
            {dragEnabled ? 'Drag a task onto the week or day grid to plan it, or use Schedule.' : 'Open the week or day view to drag a task onto the grid, or use Schedule.'}
          </p>
          {groups.map((group) => {
            const rows = byGroup.get(group) ?? []
            const open = !collapsed.has(group)
            const dueCount = rows.filter((r) => r.status.state === 'due').length
            const listId = `tasks-group-${group.replace(/\W+/g, '-')}`
            return (
              <div key={group} className="oz-group">
                <h3 className="oz-group-head">
                  <button type="button" className="oz-group-toggle" aria-expanded={open} aria-controls={listId} onClick={() => toggle(group)}>
                    <span className="oz-group-name">{group}</span>
                    <span className="oz-group-due num">{dueCount === 0 ? `${rows.length} ${rows.length === 1 ? 'task' : 'tasks'}` : `${dueCount} due`}</span>
                    <span className="oz-group-state">{open ? 'Hide' : 'Show'}</span>
                  </button>
                </h3>
                {open ? (
                  <ul id={listId} className="panel-list">
                    {rows.map(({ file, status }) => {
                      const t = file.frontmatter
                      return (
                        <li
                          key={t.id}
                          className="oz-task"
                          data-frozen={status.state === 'frozen' || undefined}
                          data-dragging={draggingId === t.id || undefined}
                          data-draggable={dragEnabled || undefined}
                          onContextMenu={(e) =>
                            openContextMenu(e, {
                              title: t.title,
                              subject: `Recurring task "${t.title}", ${interval(t)}, ${taskMinutes(t)} minutes, ${statusText(t, status)}`,
                              items: [
                                { id: 'schedule', label: 'Schedule', onSelect: () => setScheduling(t.id) },
                                { id: 'reset', label: 'Reset now', onSelect: () => void reset(file) },
                                { id: 'edit', label: 'Edit', onSelect: () => setEditing(file) },
                              ],
                            })
                          }
                          onPointerDown={(e) => {
                            if ((e.target as HTMLElement).closest('button, input, select, a, label')) return
                            onDragStart(t, e)
                          }}
                        >
                          <div className="oz-task-head">
                            <p className="oz-task-title">{t.title}</p>
                            <span className="oz-task-hint" aria-hidden="true">
                              Drag to schedule
                            </span>
                            <Button variant="quiet" onClick={() => setScheduling(scheduling === t.id ? null : t.id)} aria-expanded={scheduling === t.id} aria-label={`Schedule ${t.title}`}>
                              Schedule
                            </Button>
                            <Button variant="quiet" onClick={() => setEditing(file)} aria-label={`Edit task ${t.title}`}>
                              Edit
                            </Button>
                          </div>
                          <p className="oz-goal-meta num">{`${interval(t)}, ${taskMinutes(t)} min`}</p>
                          <div className="oz-task-foot">
                            <p className="oz-task-left num" data-due={status.state === 'due' || undefined} data-frozen={status.state === 'frozen' || undefined}>
                              {statusText(t, status)}
                            </p>
                            <Button variant="secondary" busy={resetting === t.id} onClick={() => void reset(file)} aria-label={`Done: ${t.title}`}>
                              Done
                            </Button>
                          </div>
                          {scheduling === t.id ? <SchedulePicker task={t} today={today} onSchedule={onSchedule} onClose={() => setScheduling(null)} /> : null}
                        </li>
                      )
                    })}
                  </ul>
                ) : null}
              </div>
            )
          })}
        </>
      ) : null}
    </section>
  )
}

function SchedulePicker({ task, today, onSchedule, onClose }: { task: RecurringTask; today: string; onSchedule: TasksPanelProps['onSchedule']; onClose: () => void }) {
  const [date, setDate] = useState(today)
  const [time, setTime] = useState('09:00')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const startMin = parseTime(time)
    if (date === '' || Number.isNaN(startMin)) return setNote('Set a day and a start time.')
    setBusy(true)
    const result = await onSchedule(task, date, startMin)
    setBusy(false)
    if (result === null) onClose()
    else setNote(result)
  }

  return (
    <form className="oz-picker" onSubmit={(e) => void submit(e)} aria-label={`Schedule ${task.title}`}>
      <div className="editor-row">
        <Field label="Day" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        <Field label="Start" type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} required />
      </div>
      <FormError message={note} />
      <div className="editor-actions">
        <Button type="submit" variant="primary" busy={busy}>
          Add to calendar
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

function TaskForm({ existing, groups, onClose }: { existing: EntityFile<RecurringTask> | null; groups: string[]; onClose: () => void }) {
  const current = existing?.frontmatter
  const [title, setTitle] = useState(current?.title ?? '')
  const [n, setN] = useState(String(current?.interval.n ?? 3))
  const [unit, setUnit] = useState<string>(current?.interval.unit ?? 'days')
  const [duration, setDuration] = useState(current?.durationMin === undefined ? '' : String(current.durationMin))
  const [group, setGroup] = useState(current?.group ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const count = Math.floor(Number(n))
    const minutes = Math.floor(Number(duration))
    if (title.trim() === '') return setError('Give the task a title.')
    if (!(count >= 1)) return setError('The interval must be at least 1.')
    if (duration.trim() !== '' && !(minutes >= 1 && minutes <= 1440)) return setError('The duration is a number of minutes from 1 to 1440, or leave it empty.')
    setBusy(true)
    setError(null)
    try {
      const next: RecurringTask = {
        ...(current ?? { ...baseFields(), type: 'recurring-task' as const, lastReset: nowIso() }),
        title: title.trim(),
        interval: { unit: unit as RecurringTask['interval']['unit'], n: count },
      }
      if (duration.trim() !== '') next.durationMin = minutes
      else delete next.durationMin
      if (group.trim() !== '') next.group = group.trim()
      else delete next.group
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
      await deleteEntity('recurring-task', current.id)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form className="editor" onSubmit={(e) => void submit(e)} aria-labelledby="task-form-title">
      <h2 id="task-form-title">{existing ? 'Edit task' : 'New task'}</h2>
      <Field label="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
      <div className="editor-row">
        <Field label="Every" type="number" min={1} value={n} onChange={(e) => setN(e.target.value)} required />
        <SelectField
          label="Unit"
          value={unit}
          options={[
            { value: 'hours', label: 'Hours' },
            { value: 'days', label: 'Days' },
            { value: 'weeks', label: 'Weeks' },
          ]}
          onChange={setUnit}
        />
      </div>
      <Field label="Duration" type="number" min={1} max={1440} step={5} inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} hint="Minutes. Empty means 30 when you put it in the calendar." />
      <Field label="Group" list="task-groups" value={group} onChange={(e) => setGroup(e.target.value)} hint="For example Home, Uni, Car. Optional. Tasks freeze while you are away from their group." />
      <datalist id="task-groups">
        {groups.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      <FormError message={error} />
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
