import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { concreteBlocks } from '../../shared/rituals'
import { groupsOf, NO_GROUP } from '../../shared/tasks'
import type { Block, EntityFile, Milestone, RecurringTask } from '../../shared/types'
import { useEntities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Segmented, Skeleton } from '../ui'
import { currentContextMenu, openContextMenu, separator } from '../ui/contextMenu'
import { BlockEditor, type EditorSeed, type Pending } from './BlockEditor'
import { copyOf, duplicateTimes, onDate, atTime, planMany, setLength, shiftTimes, toggledDone, changeVerb, withGoal, withKind, withStatus, withTimes } from './blockActions'
import { CheatSheet, GoToDate } from './Dialogs'
import { applyPlan, baseFields, errorMessage, newId, replay, writeEntity, type Stored } from './data'
import { dateOf, formatTime, minutesOf, weekDates } from './dates'
import { snap, timesOfSpan, type DaySpan, type Times } from './drag'
import { formatDayMonth, rangeLabels, weekdayName } from './format'
import { goalProgress } from './grids'
import { allDayMenu, blockMenu, daysMenu, moveMenu, type AllDayOps, type BlockOps } from './menus'
import { applyPick, blockIdsInDays, selectionLabel, selectionSpan, type PickMode } from './multiSelect'
import { allDayRange, dayCount, daysLabel, inRange, rangeLabel, timedInRange, type DayRange, type DaySelection } from './allDay'
import { VacationDialog, type AllDayKind, type AllDaySeed } from './VacationDialog'
import { DEFAULT_PREFS, gridOf, resolvePrefs, weekColumns, type CalendarPrefs } from './calendarPrefs'
import { MiniMonth } from './MiniMonth'
import { ConstraintsPanel, GoalsPanel } from './Panels'
import { QuickAdd } from './QuickAddBox'
import { shortcutFor } from './shortcuts'
import { TasksPanel } from './TasksPanel'
import { TaskDragChip } from './TaskDragChip'
import { planDrop, resetOnDone, taskBlockFields, taskMinutes } from './tasks'
import { useTaskDrag } from './useTaskDrag'
import { fieldsOf, planDelete, planEdit, type BlockFields, type EditPlan, type Scope } from './recurrence'
import { formatOrazioHash, parseOrazioHash, shiftRoute, visibleRange, VIEWS, type OrazioRoute, type View } from './route'
import { ScopeDialog } from './ScopeDialog'
import { FeedbackForm, ImportCis, MilestoneForm } from './SideForms'
import { UndoToast, type Toast } from './UndoToast'
import { emptyStack, record, redo, undo, type UndoStack } from './undo'
import { ViewOptions } from './ViewOptions'
import { ghostBlocks, PlansPanel, usePlanPreviews } from '../plans'
import { MonthView } from './MonthView'
import { WeekGrid, type BlockChange, type CtxTarget, type Draft } from './WeekGrid'
import { YearView } from './YearView'
import './orazio.css'

type PanelId = 'goals' | 'tasks' | 'constraints' | 'plans'

type Aside =
  | { kind: 'block'; key: string; seed: EditorSeed }
  | { kind: 'milestone'; existing: EntityFile<Milestone> | null }
  | { kind: 'feedback'; target: string; about: string }
  | { kind: 'import' }

interface Clipboard {
  fields: BlockFields
  notes: string
}

const VIEW_OPTIONS: { value: View; label: string }[] = VIEWS.map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }))
const PANEL_OPTIONS: { value: PanelId; label: string }[] = [
  { value: 'goals', label: 'Goals' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'constraints', label: 'Constraints' },
  { value: 'plans', label: 'Plans' },
]

function subscribeHash(callback: () => void): () => void {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}

/** Block shortcuts act when nothing else that takes keys has focus: the page itself or a block. */
function onBlockOrPage(target: EventTarget | null): boolean {
  return target === document.body || (target instanceof HTMLElement && target.closest('[data-block-id]') !== null)
}

const nameOf = (blocks: readonly Block[]): string => (blocks.length === 1 ? `“${blocks[0]?.title ?? ''}”` : `${blocks.length} blocks`)

function GridSkeleton() {
  return (
    <div className="orazio-skeleton" aria-hidden="true">
      <Skeleton height="3rem" />
      <Skeleton height="22rem" />
    </div>
  )
}

export function Orazio() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash)
  const now = useNow(30_000)
  const today = dateOf(now)
  const route = useMemo(() => parseOrazioHash(hash, today), [hash, today])

  const blocks = useEntities('block')
  const goals = useEntities('goal')
  const milestones = useEntities('milestone')
  const constraints = useEntities('constraint')
  const tasks = useEntities('recurring-task')
  const planPreviews = usePlanPreviews()
  const planGhosts = useMemo(() => ghostBlocks(planPreviews.data ?? []), [planPreviews.data])

  const [panel, setPanel] = useState<PanelId>('goals')
  const [aside, setAside] = useState<Aside | null>(null)
  const [draft, setDraft] = useState<Times | null>(null)
  const [quickDraft, setQuickDraft] = useState<Draft | null>(null)
  const [revealed, setRevealed] = useState<Times | null>(null)
  const [stack, setStack] = useState<UndoStack<Stored>>(emptyStack)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scopeAsk, setScopeAsk] = useState<{ action: string; resolve: (scope: Scope | null) => void } | null>(null)
  const [counter, setCounter] = useState(0)
  const [taskNote, setTaskNote] = useState<{ tone: 'ok' | 'warn' | 'refused'; text: string } | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [selection, setSelection] = useState<string[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [clipboard, setClipboard] = useState<Clipboard | null>(null)
  const [prefs, setPrefs] = useState<CalendarPrefs>(DEFAULT_PREFS)
  const [daySel, setDaySel] = useState<DaySelection | null>(null)
  const [allDaySeed, setAllDaySeed] = useState<AllDaySeed | null>(null)
  const [gotoOpen, setGotoOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [scrollKey, setScrollKey] = useState(0)
  const [quickSeed, setQuickSeed] = useState<{ text: string; key: number } | null>(null)
  const toastCount = useRef(0)
  const hoverDay = useRef<string | null>(null)
  const quickRef = useRef<HTMLInputElement>(null)
  const pending = useRef<(() => Pending | null) | null>(null)

  const blockList = useMemo(() => blocks.items.map((f) => f.frontmatter), [blocks.items])
  const files = useMemo(() => new Map<string, Stored>(blocks.items.map((f) => [f.frontmatter.id, f as Stored])), [blocks.items])
  const goalList = useMemo(() => goals.items.map((f) => f.frontmatter), [goals.items])
  const milestoneList = useMemo(() => milestones.items.map((f) => f.frontmatter), [milestones.items])
  const constraintList = useMemo(() => constraints.items.map((f) => f.frontmatter), [constraints.items])
  const taskList = useMemo(() => tasks.items.map((f) => f.frontmatter), [tasks.items])
  const groupNames = useMemo(() => groupsOf(taskList).filter((g) => g !== NO_GROUP), [taskList])
  const colours = useMemo(() => new Map(goalList.map((g) => [g.id, g.colour])), [goalList])
  const goalNames = useMemo(() => new Map(goalList.map((g) => [g.id, g.title])), [goalList])
  const grid = useMemo(() => gridOf(prefs), [prefs])

  const range = useMemo(() => visibleRange(route), [route])
  const concrete = useMemo(() => concreteBlocks(blockList, range.from, range.to), [blockList, range])
  const selectedBlocks = useMemo(() => concrete.filter((b) => selection.includes(b.id)), [concrete, selection])
  const thisWeek = useMemo(() => {
    const days = weekDates(today)
    return goalProgress(blockList, days[0] ?? today, days[6] ?? today)
  }, [blockList, today])

  /** Choosing days also selects their timed blocks, so one selection drives move, duplicate and delete. */
  function pickDays(next: DaySelection | null): void {
    setDaySel(next)
    if (next) setSelection(blockIdsInDays(concrete, next))
  }

  const pickMany = (ids: string[], mode: PickMode): void => setSelection((list) => applyPick(list, ids, mode))
  const toggleDay = (date: string): void => pickMany(blockIdsInDays(concrete, { from: date, to: date }), 'toggle')
  const clearSelection = (): void => {
    setSelection([])
    setDaySel(null)
  }

  const go = useCallback((next: OrazioRoute) => {
    setSelection([])
    setDaySel(null)
    setRevealed(null)
    window.location.hash = formatOrazioHash(next)
  }, [])

  const dismissToast = useCallback(() => setToast(null), [])
  const setPending = useCallback((read: (() => Pending | null) | null) => {
    pending.current = read
  }, [])

  useEffect(() => {
    window.aos.invoke('shell:get-settings').then(
      (settings) => setPrefs(resolvePrefs(settings.calendar)),
      () => undefined,
    )
  }, [])

  function changePrefs(next: CalendarPrefs): void {
    setPrefs(next)
    window.aos.invoke('shell:set-settings', { calendar: next }).catch((e: unknown) => setError(errorMessage(e)))
  }

  // ---- editing ----------------------------------------------------------------------------------

  function askScope(action: string): Promise<Scope | null> {
    return new Promise((resolve) => setScopeAsk({ action, resolve }))
  }

  function chooseScope(scope: Scope | null): void {
    scopeAsk?.resolve(scope)
    setScopeAsk(null)
  }

  function seriesOf(block: Block): Block | undefined {
    return block.seriesId === undefined ? undefined : blockList.find((b) => b.id === block.seriesId)
  }

  function notesOf(block: Block): string {
    return files.get(block.id)?.body ?? (block.seriesId ? files.get(block.seriesId)?.body : undefined) ?? ''
  }

  function say(text: string, undoable = true): void {
    toastCount.current += 1
    setToast({ id: toastCount.current, text, undo: undoable })
  }

  /** Applies a plan as one undo step; `label` is also the toast text. */
  async function run(label: string, plan: EditPlan, notes?: string): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const edit = await applyPlan(label, plan, files, notes)
      setStack((s) => record(s, edit))
      if (edit.changes.length > 0) say(label)
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  /**
   * Saves a new block (target null) or an edit/move of a shown one. Repeating blocks ask the scope unless `opts.scope`
   * is given (status changes and the done tick always mean "this occurrence").
   */
  async function save(target: Block | null, fields: BlockFields, notes: string | undefined, action: string, opts: { label?: string; scope?: Scope } = {}): Promise<boolean> {
    if (target === null) {
      const block: Block = { ...baseFields(), type: 'block', source: 'manual', ...fields }
      return run(opts.label ?? `Created “${fields.title}”`, { put: [block], remove: [] }, notes)
    }
    const series = seriesOf(target)
    let scope: Scope = opts.scope ?? 'this'
    if (series && opts.scope === undefined) {
      const chosen = await askScope(action)
      if (chosen === null) return false
      scope = chosen
    }
    const ok = await run(opts.label ?? `Changed “${target.title}”`, planEdit({ target, series, fields, scope, newId }), notes ?? notesOf(target))
    if (ok) await resetTaskOnDone(target, fields)
    return ok
  }

  /** FR-ORA-19: marking a block that came from a task as done resets the task's countdown to the block's end. */
  async function resetTaskOnDone(before: Block, fields: BlockFields): Promise<void> {
    const file = before.taskId === undefined ? undefined : tasks.items.find((f) => f.frontmatter.id === before.taskId)
    if (!file) return
    const lastReset = resetOnDone(before, { status: fields.status, end: fields.end, taskId: before.taskId }, file.frontmatter.lastReset)
    if (lastReset === null) return
    try {
      await writeEntity({ ...file.frontmatter, lastReset }, file.body, file.path)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  /** Puts a task into the calendar (drag or Schedule). Returns the refusal note, or null when the block was created. */
  async function placeTask(task: RecurringTask, date: string, startMin: number): Promise<string | null> {
    const plan = planDrop(task, blockList, constraintList, date, startMin)
    if (!plan.ok) {
      setTaskNote({ tone: 'refused', text: plan.note })
      return plan.note
    }
    const block: Block = { ...baseFields(), type: 'block', source: 'manual', ...taskBlockFields(task, plan.start, plan.end) }
    if (!(await run(`Scheduled “${task.title}”`, { put: [block], remove: [] }))) return 'The block could not be saved.'
    setTaskNote(plan.warning ? { tone: 'warn', text: plan.warning } : { tone: 'ok', text: `${task.title} is in the calendar on ${weekdayName(date)} at ${formatTime(startMin)}.` })
    return null
  }

  /** Several blocks at once: occurrences change "this one only", all as one undo step. */
  async function change(label: string, targets: Block[], build: (block: Block) => BlockFields, mode: 'ask' | 'this', action = 'Change'): Promise<void> {
    const only = targets.length === 1 ? targets[0] : undefined
    if (only) {
      await save(only, build(only), undefined, action, { label, ...(mode === 'this' ? { scope: 'this' as const } : {}) })
      return
    }
    if (targets.length === 0) return
    const plan = planMany({ targets, seriesOf, newId, fields: build })
    if (await run(label, plan)) await Promise.all(targets.map((t) => resetTaskOnDone(t, build(t))))
  }

  /** New manual blocks copied from `sources` (duplicate, copy to, Alt+drag, paste). */
  async function createCopies(label: string, sources: readonly { fields: BlockFields; notes: string }[], timesFor: (fields: BlockFields) => Times): Promise<void> {
    const put: Block[] = sources.map(({ fields }) => ({ ...baseFields(), type: 'block', source: 'manual', ...copyOf(fields, timesFor(fields)) }))
    await run(label, { put, remove: [] }, sources.length === 1 ? sources[0]?.notes : undefined)
  }

  const copyBlocks = (label: string, sources: Block[], timesFor: (times: Times) => Times): Promise<void> =>
    createCopies(label, sources.map((b) => ({ fields: fieldsOf(b), notes: notesOf(b) })), timesFor)

  async function move(block: Block, times: Times): Promise<void> {
    await save(block, { ...fieldsOf(block), ...times }, undefined, 'Move', { label: `${changeVerb(block, times)} “${block.title}”` })
  }

  async function moveMany(changes: BlockChange[]): Promise<void> {
    const times = new Map(changes.map((c) => [c.block.id, c.times]))
    await change(`Moved ${changes.length} blocks`, changes.map((c) => c.block), (b) => withTimes(fieldsOf(b), times.get(b.id) ?? { start: b.start, end: b.end }), 'this')
  }

  async function remove(targets: Block[]): Promise<void> {
    const only = targets.length === 1 ? targets[0] : undefined
    const label = `Deleted ${nameOf(targets)}`
    if (only) {
      const series = seriesOf(only)
      let scope: Scope = 'this'
      if (series) {
        const chosen = await askScope('Delete')
        if (chosen === null) return
        scope = chosen
      }
      if (!(await run(label, planDelete({ target: only, series, scope })))) return
    } else if (targets.length > 1) {
      if (!(await run(label, planMany({ targets, seriesOf, newId, fields: () => null })))) return
    }
    setSelection([])
    setPicked(null)
    setAside((a) => (a?.kind === 'block' && targets.some((t) => t.id === a.seed.target?.id) ? null : a))
  }

  async function step(direction: 'undo' | 'redo'): Promise<void> {
    const result = direction === 'undo' ? undo(stack) : redo(stack)
    if (!result) return
    setStack(result.stack)
    try {
      await replay(result.edit, direction)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const ops: BlockOps = {
    edit: (b) => openBlock(b),
    duplicate: (bs) => void copyBlocks(`Duplicated ${nameOf(bs)}`, bs, duplicateTimes),
    copy: (b) => copyToClipboard(b),
    copyTo: (bs, when) => void copyBlocks(`Copied ${nameOf(bs)} to ${when === 'tomorrow' ? 'tomorrow' : 'next week'}`, bs, (b) => shiftTimes(b, 0, when === 'tomorrow' ? 1 : 7)),
    shift: (bs, minutes, days) => void change(`Moved ${nameOf(bs)}`, bs, (b) => withTimes(fieldsOf(b), shiftTimes(b, minutes, days)), 'ask', 'Move'),
    length: (bs, minutes) => void change(`Resized ${nameOf(bs)}`, bs, (b) => withTimes(fieldsOf(b), setLength(b, minutes)), 'ask'),
    status: (bs, status) => void change(`Marked ${nameOf(bs)} ${status}`, bs, (b) => withStatus(fieldsOf(b), status), 'this'),
    goal: (bs, goal) => void change(`Changed ${nameOf(bs)}`, bs, (b) => withGoal(fieldsOf(b), goal), 'ask'),
    kind: (bs, kind) => void change(`Changed ${nameOf(bs)}`, bs, (b) => withKind(fieldsOf(b), kind), 'ask'),
    feedback: (b) => feedbackOnBlock(b),
    remove: (bs) => void remove(bs),
  }

  function copyToClipboard(block: Block): void {
    setClipboard({ fields: fieldsOf(block), notes: notesOf(block) })
    say(`Copied “${block.title}”. Ctrl+V pastes it.`, false)
  }

  function pasteAt(date: string, startMin?: number): void {
    if (!clipboard) return
    const times = (f: BlockFields): Times => (startMin === undefined ? onDate(f, date) : atTime(f, date, startMin))
    void createCopies(`Pasted “${clipboard.fields.title}”`, [clipboard], times)
  }

  function toggleDone(block: Block): void {
    const next = toggledDone(block.status)
    void change(`Marked “${block.title}” ${next}`, [block], (b) => withStatus(fieldsOf(b), toggledDone(b.status)), 'this')
  }

  function toggleSelect(block: Block): void {
    setSelection((list) => {
      if (list.includes(block.id)) return list.filter((id) => id !== block.id)
      const before = list.length === 0 && picked !== null && picked !== block.id && concrete.some((b) => b.id === picked) ? [picked] : list
      return [...before, block.id]
    })
  }

  // ---- dragging a task onto the grid (FR-ORA-19) --------------------------------------------------

  const taskDrag = useTaskDrag((task, slot) => {
    void placeTask(task, slot.date, slot.startMin)
  })
  const dragTask = taskDrag.active?.task ?? null
  const taskGhost = useMemo(() => {
    const slot = taskDrag.active?.slot
    if (!dragTask || !slot) return null
    const plan = planDrop(dragTask, blockList, constraintList, slot.date, slot.startMin)
    const label = plan.ok ? (plan.warning ? 'Overlaps a fixed window' : null) : `Away from ${dragTask.group ?? 'there'}, not allowed`
    return { date: slot.date, startMin: slot.startMin, endMin: slot.startMin + taskMinutes(dragTask), state: plan.ok ? (plan.warning ? ('warn' as const) : ('ok' as const)) : ('refused' as const), label }
  }, [taskDrag.active?.slot, dragTask, blockList, constraintList])

  // ---- opening panels ---------------------------------------------------------------------------

  function editorFor(block: Block): Aside {
    const series = seriesOf(block)
    const fields = fieldsOf(block)
    if (series?.recurrence) fields.recurrence = series.recurrence
    return { kind: 'block', key: `${block.id}@${block.updated}@${block.start}@${block.end}@${block.status}`, seed: { target: block, fields, notes: notesOf(block) } }
  }

  /** Saves what was typed in the editor being left (undoable, like every change). */
  function keepTyped(left: Pending): void {
    if (aside?.kind !== 'block') return
    const target = aside.seed.target
    void save(target, left.fields, left.notes, 'Change', { label: target ? `Saved “${left.fields.title}”` : `Added “${left.fields.title}”` }).then((ok) => {
      // Not written (the series question was cancelled, or saving failed): bring the typed block back.
      if (!ok) setAside({ kind: 'block', key: `back-${Date.now()}`, seed: { target, fields: left.fields, notes: left.notes, unsaved: true } })
    })
  }

  /** Every way out of the editor that is not Cancel or Delete goes through here. */
  function openAside(next: Aside): void {
    const left = pending.current?.()
    if (left) keepTyped(left)
    setAside(next)
  }

  function openBlock(block: Block): void {
    setError(null)
    // Opening the open block again goes into its title instead of starting over.
    if (aside?.kind === 'block' && aside.seed.target?.id === block.id) {
      document.querySelector<HTMLInputElement>('.orazio-aside .editor input')?.focus()
      return
    }
    openAside(editorFor(block))
  }

  function openNew(span: DaySpan, title = ''): void {
    const times = timesOfSpan(span)
    const left = pending.current?.()
    // A draft that was never saved just moves to the new time, with everything written in it.
    const carried = left && aside?.kind === 'block' && aside.seed.target === null && title === '' ? left : null
    if (left && !carried) keepTyped(left)
    const fields: BlockFields = carried ? { ...carried.fields, ...times } : { title, kind: 'other', outdoor: false, status: 'planned', ...times }
    setError(null)
    setCounter((n) => n + 1)
    setAside({ kind: 'block', key: `new-${counter}`, seed: { target: null, fields, notes: carried?.notes ?? '', ...(carried || title !== '' ? { unsaved: true } : {}) } })
  }

  // The open block was changed from outside the editor (dragged, ticked, undone): show the new values,
  // or Save would put the old ones back. Typed input that is not saved yet stays, on top of them.
  useEffect(() => {
    if (aside?.kind !== 'block' || !aside.seed.target) return
    const fresh = concrete.find((b) => b.id === aside.seed.target?.id)
    if (!fresh) return
    const seen = aside.seed.target
    if (fresh.start === seen.start && fresh.end === seen.end && fresh.status === seen.status && fresh.updated === seen.updated) return
    const next = editorFor(fresh)
    const left = pending.current?.()
    if (left && next.kind === 'block') {
      const times = fresh.start !== seen.start || fresh.end !== seen.end ? { start: fresh.start, end: fresh.end } : {}
      const status = fresh.status !== seen.status ? { status: fresh.status } : {}
      next.seed = { target: fresh, fields: { ...left.fields, ...times, ...status }, notes: left.notes, unsaved: true }
    }
    // The new data arrives from outside React state (files on disk), so this has to happen after the render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAside(next)
    // `editorFor` only reads what `concrete` was built from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [concrete, aside])

  /** Next full hour, kept inside the shown hours. */
  function nextHour(): number {
    return Math.min(grid.end - 60, Math.max(grid.start, Math.ceil(snap(minutesOf(now)) / 60) * 60))
  }

  function newBlockOn(date: string, title = ''): void {
    const startMin = nextHour()
    openNew({ date, startMin, endMin: startMin + 60 }, title)
  }

  function newBlock(): void {
    newBlockOn(route.view === 'day' || route.view === 'week' ? (range.from <= today && today <= range.to ? today : route.date) : today)
  }

  function feedbackOnBlock(block: Block): void {
    openAside({ kind: 'feedback', target: block.seriesId ?? block.id, about: `"${block.title}"` })
  }

  /** Brings a date into view when it lies outside what is shown. */
  function reveal(date: string): void {
    if (date < range.from || date > range.to || route.view === 'year') go({ view: route.view === 'day' ? 'day' : 'week', date })
  }

  function quickCreate(fields: BlockFields): void {
    const when = `${weekdayName(dateOf(fields.start))} ${formatDayMonth(dateOf(fields.start))}, ${formatTime(minutesOf(fields.start))}`
    void save(null, fields, undefined, 'Create', { label: `Added “${fields.title}”, ${when}` }).then((ok) => {
      if (!ok) return
      reveal(dateOf(fields.start))
      setRevealed({ start: fields.start, end: fields.end })
    })
  }

  /** A quick add line with no time or no title: the editor takes over with what was understood. */
  function quickEdit(title: string, date: string | undefined, startMin: number | undefined): void {
    const day = date ?? (route.view === 'day' ? route.date : today)
    reveal(day)
    if (startMin === undefined) newBlockOn(day, title)
    else openNew({ date: day, startMin, endMin: Math.min(1440, startMin + 60) }, title)
  }

  function jumpTo(date: string): void {
    setGotoOpen(false)
    go({ view: route.view, date })
  }

  function pickDay(date: string): void {
    go({ view: route.view === 'week' || route.view === 'day' ? route.view : 'day', date })
  }

  // ---- vacations and all-day entries ------------------------------------------------------------

  function openAllDay(kind: AllDayKind, range: DayRange): void {
    setError(null)
    setAllDaySeed({ mode: 'new', kind, range })
  }

  function editAllDay(block: Block, rename: boolean): void {
    setError(null)
    setAllDaySeed({ mode: 'edit', block, range: allDayRange(block), notes: notesOf(block), rename })
  }

  async function saveAllDay(fields: BlockFields, notes: string, edit: Block | null): Promise<void> {
    const days = daysLabel(dayCount(allDayRange(fields)))
    const ok = edit
      ? await save(edit, fields, notes, 'Change', { label: `Changed “${fields.title}”` })
      : await save(null, fields, notes, 'Create', { label: `Added “${fields.title}”, ${days}` })
    if (!ok) return
    setAllDaySeed(null)
    setDaySel(null)
    reveal(dateOf(fields.start))
  }

  function toggleBlocking(block: Block): void {
    const fields = fieldsOf(block)
    if (block.free === true) delete fields.free
    else fields.free = true
    void save(block, fields, undefined, 'Change', { label: `“${block.title}” ${block.free === true ? 'blocks' : 'no longer blocks'} planning` })
  }

  const allDayOps: AllDayOps = {
    add: openAllDay,
    edit: editAllDay,
    toggleBlocking,
    remove: (block) => void remove([block]),
    clear: clearSelection,
  }

  // ---- context menus ----------------------------------------------------------------------------

  function onContext(e: MouseEvent, target: CtxTarget): void {
    if (target.kind === 'block') {
      openContextMenu(e, blockMenu(target.block, selectedBlocks, goalList, ops))
    } else if (target.kind === 'slot') {
      const { date, startMin } = target
      openContextMenu(e, {
        title: `${weekdayName(date)} ${formatDayMonth(date)}, ${formatTime(startMin)}`,
        subject: `An empty calendar slot on ${weekdayName(date)} ${date} at ${formatTime(startMin)}`,
        items: [
          { id: 'new', label: 'New block here', shortcut: 'N', onSelect: () => openNew({ date, startMin, endMin: Math.min(1440, startMin + 60) }) },
          ...(clipboard ? [{ id: 'paste', label: 'Paste here', shortcut: 'Ctrl+V', onSelect: () => pasteAt(date, startMin) }] : []),
          { id: 'quick', label: 'Quick add at this time…', onSelect: () => setQuickSeed({ text: ` ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)} ${formatTime(startMin)}`, key: Date.now() }) },
          separator,
          { id: 'day', label: 'Go to this day', onSelect: () => go({ view: 'day', date }) },
          { id: 'keys', label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => setHelpOpen(true) },
        ],
      })
    } else if (target.kind === 'allday') {
      openContextMenu(e, allDayMenu(target.block, allDayOps))
    } else if (target.kind === 'day' && daySel !== null && inRange(target.date, daySel)) {
      openContextMenu(e, daysMenu(daySel, allDayOps, true))
    } else if (target.kind === 'day') {
      const { date } = target
      const add = daysMenu({ from: date, to: date }, allDayOps, false).items
      openContextMenu(e, {
        title: `${weekdayName(date)} ${formatDayMonth(date)}`,
        subject: `The calendar day ${weekdayName(date)} ${date}`,
        items: [
          { id: 'open', label: 'Open day', onSelect: () => go({ view: 'day', date }) },
          { id: 'new', label: 'New block on this day', onSelect: () => newBlockOn(date) },
          separator,
          ...add,
        ],
      })
    } else {
      const { milestone } = target
      openContextMenu(e, {
        title: milestone.title,
        subject: `Milestone "${milestone.title}" on ${milestone.date}`,
        items: [{ id: 'edit', label: 'Edit', onSelect: () => openMilestone(milestone) }],
      })
    }
  }

  function openMilestone(m: Milestone): void {
    const file = milestones.items.find((f) => f.frontmatter.id === m.id)
    if (file) openAside({ kind: 'milestone', existing: file })
  }

  /** What is used now and then; every item also has its shortcut or its place in the side panel. */
  function moreMenu() {
    return {
      title: 'Calendar',
      subject: `The calendar, ${labels.title}`,
      items: [
        { id: 'goto', label: 'Go to date…', shortcut: 'G', onSelect: () => setGotoOpen(true) },
        { id: 'undo', label: 'Undo', shortcut: 'Ctrl+Z', disabled: stack.past.length === 0, onSelect: () => void step('undo') },
        { id: 'redo', label: 'Redo', shortcut: 'Ctrl+Y', disabled: stack.future.length === 0, onSelect: () => void step('redo') },
        separator,
        { id: 'milestone', label: 'New milestone…', onSelect: () => openAside({ kind: 'milestone', existing: null }) },
        { id: 'import', label: 'Import CIS timetable…', onSelect: () => openAside({ kind: 'import' }) },
        { id: 'feedback', label: 'Feedback on the schedule…', onSelect: () => openAside({ kind: 'feedback', target: 'schedule', about: 'the schedule' }) },
        separator,
        { id: 'keys', label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => setHelpOpen(true) },
      ],
    }
  }

  // ---- keyboard ---------------------------------------------------------------------------------

  useEffect(() => {
    function currentTargets(): Block[] {
      if (selectedBlocks.length > 0) return selectedBlocks
      const id = picked ?? (aside?.kind === 'block' ? (aside.seed.target?.id ?? null) : null)
      const one = id === null ? undefined : concrete.find((b) => b.id === id)
      return one ? [one] : []
    }

    function onKey(e: KeyboardEvent): void {
      if (scopeAsk || gotoOpen || helpOpen) return
      if (document.querySelector('dialog[open]') || currentContextMenu() !== null) return
      const typing = isTyping(e.target)
      if (typing) {
        if (e.key === 'Escape' && aside) setAside(null)
        return
      }
      const action = shortcutFor(e, e.target instanceof HTMLElement && e.target.closest('[data-block-id]') !== null)
      if (action === null) return
      const scoped = onBlockOrPage(e.target)
      const targets = scoped ? currentTargets() : []
      const hasText = (window.getSelection()?.toString() ?? '') !== ''
      switch (action) {
        case 'undo':
        case 'redo':
          e.preventDefault()
          void step(action)
          return
        case 'today':
          go({ view: route.view, date: today })
          setScrollKey((n) => n + 1)
          break
        case 'previous':
          go(shiftRoute(route, -1))
          break
        case 'next':
          go(shiftRoute(route, 1))
          break
        case 'day':
        case 'week':
        case 'month':
        case 'year':
          go({ view: action, date: route.date })
          break
        case 'new':
          newBlock()
          break
        case 'quick':
          quickRef.current?.focus()
          break
        case 'goto':
          setGotoOpen(true)
          break
        case 'help':
          setHelpOpen(true)
          break
        case 'edit':
          if (!scoped || !targets[0] || (e.key === 'Enter' && e.target !== document.body)) return
          openBlock(targets[0])
          break
        case 'delete':
          if (targets.length === 0) return
          void remove(targets)
          break
        case 'duplicate':
          if (targets.length === 0) return
          ops.duplicate(targets)
          break
        case 'toggle-done':
          if (!targets[0]) return
          toggleDone(targets[0])
          break
        case 'copy': {
          const first = targets[0]
          if (!first || hasText) return
          copyToClipboard(first)
          break
        }
        case 'paste': {
          if (!scoped || !clipboard) return
          const first = targets[0]
          pasteAt(hoverDay.current ?? (first ? dateOf(first.start) : today))
          break
        }
        case 'select-all':
          pickMany(blockIdsInDays(concrete, range), 'replace')
          break
        case 'escape':
          if (daySel !== null) clearSelection()
          else if (selection.length > 0) setSelection([])
          else if (aside) setAside(null)
          else if (picked !== null) setPicked(null)
          else if (toast) setToast(null)
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ---- render -----------------------------------------------------------------------------------

  const labels = rangeLabels(route)
  const dates = route.view === 'day' ? [route.date] : weekColumns(route.date, prefs.showWeekends)
  const selectedId = aside?.kind === 'block' ? (aside.seed.target?.id ?? null) : null
  const editing = aside !== null && aside.kind !== 'import'

  function calendar() {
    if (blocks.state === 'loading') return <GridSkeleton />
    if (blocks.state === 'error') return <ErrorState title="The calendar could not be loaded." detail={blocks.error} onRetry={blocks.reload} />
    return (
      <>
        {blocks.state === 'empty' ? <EmptyState title="No blocks yet. Drag on the grid to plan the first one." actionLabel="New block" onAction={newBlock} /> : null}
        {route.view === 'week' || route.view === 'day' ? (
          <WeekGrid
            dates={dates}
            today={today}
            nowMs={now}
            blocks={concrete}
            colours={colours}
            goalNames={goalNames}
            constraints={constraintList}
            milestones={milestoneList}
            grid={grid}
            density={prefs.hourHeight}
            planGhosts={planGhosts}
            taskGhost={taskGhost}
            selectedId={selectedId}
            selection={new Set(selection)}
            draft={draft ?? quickDraft}
            reveal={revealed}
            scrollKey={scrollKey}
            notesOf={notesOf}
            onCreate={openNew}
            onOpen={openBlock}
            onChange={(block, times) => void move(block, times)}
            onChangeMany={(changes) => void moveMany(changes)}
            onCopy={(block, times) => void copyBlocks(`Copied “${block.title}”`, [block], () => times)}
            onToggleDone={toggleDone}
            onToggleSelect={toggleSelect}
            onSelectMany={pickMany}
            onToggleDay={toggleDay}
            onPick={(block) => setPicked(block?.id ?? null)}
            onHoverDay={(date) => {
              hoverDay.current = date
            }}
            onContext={onContext}
            onOpenDay={(date) => go({ view: 'day', date })}
            onOpenMilestone={openMilestone}
            daySel={daySel}
            onDaySelect={pickDays}
            onOpenAllDay={(block) => editAllDay(block, false)}
            onDeleteAllDay={(block) => void remove([block])}
          />
        ) : null}
        {route.view === 'month' ? (
          <MonthView
            date={route.date}
            today={today}
            blocks={concrete}
            colours={colours}
            milestones={milestoneList}
            onOpenDay={(date) => go({ view: 'day', date })}
            onOpenWeek={(date) => go({ view: 'week', date })}
            onContext={onContext}
            daySel={daySel}
            onDaySelect={pickDays}
            onOpenAllDay={(block) => editAllDay(block, false)}
            onToggleDay={toggleDay}
            selection={new Set(selection)}
          />
        ) : null}
        {route.view === 'year' ? yearView() : null}
      </>
    )
  }

  function yearView() {
    if (goals.state === 'loading' || milestones.state === 'loading') return <GridSkeleton />
    if (goals.state === 'error') return <ErrorState title="Goals could not be loaded." detail={goals.error} onRetry={goals.reload} />
    if (goals.state === 'empty' && milestones.state === 'empty') {
      return (
        <EmptyState
          title="Goals appear here as spans across the year, with their milestones."
          actionLabel="Create a goal"
          onAction={() => {
            setPanel('goals')
            setAside(null)
          }}
        />
      )
    }
    return (
      <YearView
        year={Number(route.date.slice(0, 4))}
        today={today}
        goals={goalList}
        milestones={milestoneList}
        onOpenMonth={(date) => go({ view: 'month', date })}
      />
    )
  }

  function side() {
    if (aside?.kind === 'block') {
      const target = aside.seed.target
      return (
        <BlockEditor
          key={aside.key}
          onPending={setPending}
          seed={aside.seed}
          goals={goalList}
          blocks={blockList}
          groups={groupNames}
          busy={busy}
          error={error}
          onDraft={setDraft}
          onCancel={() => setAside(null)}
          onSave={(fields, notes) => {
            void save(target, fields, notes, 'Change').then((ok) => {
              if (ok) setAside(null)
            })
          }}
          {...(target ? { onDelete: () => void remove([target]), onFeedback: () => feedbackOnBlock(target) } : {})}
        />
      )
    }
    if (aside?.kind === 'milestone') {
      return <MilestoneForm key={aside.existing?.frontmatter.id ?? 'new'} existing={aside.existing} goals={goalList} defaultDate={route.date} onClose={() => setAside(null)} />
    }
    if (aside?.kind === 'feedback') return <FeedbackForm target={aside.target} about={aside.about} onClose={() => setAside(null)} />
    if (aside?.kind === 'import') return <ImportCis onClose={() => setAside(null)} />
    return (
      <div className="side-tabs">
        <MiniMonth date={route.date} today={today} range={route.view === 'year' ? null : range} blocks={blockList} onPick={pickDay} />
        <Segmented label="Panel" options={PANEL_OPTIONS} value={panel} onChange={setPanel} />
        {panel === 'goals' ? <GoalsPanel goals={goals} progress={thisWeek} today={today} /> : null}
        {panel === 'tasks' ? (
          <TasksPanel
            tasks={tasks}
            blocks={blockList}
            today={today}
            dragEnabled={route.view === 'week' || route.view === 'day'}
            draggingId={dragTask?.id ?? null}
            onDragStart={(task, e) => {
              setTaskNote(null)
              taskDrag.begin(task, e)
            }}
            onSchedule={placeTask}
          />
        ) : null}
        {panel === 'constraints' ? <ConstraintsPanel constraints={constraints} /> : null}
        {panel === 'plans' ? <PlansPanel /> : null}
      </div>
    )
  }

  return (
    <section className="screen-body orazio">
      <header className="orazio-bar">
        <h1>Orazio</h1>
        <div className="orazio-nav" role="group" aria-label="Move through time">
          <Button variant="secondary" onClick={() => go(shiftRoute(route, -1))} title="Previous (J or Left arrow)" aria-label="Previous">
            ‹
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              go({ view: route.view, date: today })
              setScrollKey((n) => n + 1)
            }}
            title="T"
          >
            Today
          </Button>
          <Button variant="secondary" onClick={() => go(shiftRoute(route, 1))} title="Next (K or Right arrow)" aria-label="Next">
            ›
          </Button>
        </div>
        <div className="orazio-range">
          <h2 className="orazio-title num">{labels.title}</h2>
          <p className="screen-sub">{labels.sub}</p>
        </div>
        <Segmented label="View (D, W, M, Y)" options={VIEW_OPTIONS} value={route.view} onChange={(view) => go({ view, date: route.date })} />
        <Button variant="quiet" aria-haspopup="menu" onClick={(e) => openContextMenu(e, moreMenu())}>
          More ▾
        </Button>
        <Button variant={editing ? 'secondary' : 'primary'} onClick={newBlock} title="N">
          New block
        </Button>
      </header>

      <div className="orazio-bar">
        <QuickAdd
          inputRef={quickRef}
          seed={quickSeed}
          now={now}
          {...(route.view === 'day' ? { defaultDate: route.date } : {})}
          onPreview={setQuickDraft}
          onCreate={quickCreate}
          onTitle={quickEdit}
          onLeave={() => quickRef.current?.blur()}
        />
        <ViewOptions prefs={prefs} onChange={changePrefs} />
      </div>

      {error && aside?.kind !== 'block' ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      {selectedBlocks.length > 0 || daySel !== null ? (
        // One floating bar for days and blocks, so selecting never shifts the headers under the pointer.
        <div className="oz-selbar" role="region" aria-label="Selection" onContextMenu={daySel ? (e) => openContextMenu(e, daysMenu(daySel, allDayOps, true)) : undefined}>
          <span className="oz-selbar-count num" role="status">
            {selectedBlocks.length > 0 ? selectionLabel(selectedBlocks.length, selectionSpan(selectedBlocks)) : `${daySel ? rangeLabel(daySel) : ''} selected`}
          </span>
          {daySel ? (
            <>
              <Button variant="quiet" onClick={() => allDayOps.add('vacation', daySel)}>
                Add vacation…
              </Button>
              <Button variant="quiet" onClick={() => allDayOps.add('event', daySel)}>
                Add all-day event…
              </Button>
            </>
          ) : null}
          {selectedBlocks.length > 0 ? (
            <>
              <Button variant="quiet" onClick={() => pickMany(blockIdsInDays(concrete, range), 'replace')}>
                Select all
              </Button>
              <Button variant="quiet" onClick={() => ops.duplicate(selectedBlocks)}>
                Duplicate
              </Button>
              <Button variant="quiet" aria-haspopup="menu" onClick={(e) => openContextMenu(e, moveMenu(selectedBlocks, ops))}>
                Change time ▾
              </Button>
              <Button variant="quiet" onClick={() => ops.status(selectedBlocks, 'done')}>
                Mark done
              </Button>
              <Button variant="quiet" onClick={() => ops.remove(selectedBlocks)}>
                Delete
              </Button>
            </>
          ) : null}
          <Button variant="quiet" onClick={clearSelection} title="Esc">
            Clear
          </Button>
        </div>
      ) : null}

      {taskNote ? (
        <p className="oz-note" data-tone={taskNote.tone} role="status">
          {taskNote.text}
        </p>
      ) : null}

      <div className="orazio-main">
        <div className="orazio-calendar" data-view={route.view}>
          {calendar()}
        </div>
        <aside className="orazio-aside" aria-label="Details">
          {side()}
        </aside>
      </div>
      <TaskDragChip drag={taskDrag.active} chipRef={taskDrag.chip} />
      <ScopeDialog action={scopeAsk?.action ?? null} onChoose={chooseScope} />
      <GoToDate open={gotoOpen} now={now} date={route.date} onGo={jumpTo} onClose={() => setGotoOpen(false)} />
      <VacationDialog
        seed={allDaySeed}
        goals={goalList}
        groups={groupNames}
        timedIn={(range) => timedInRange(concreteBlocks(blockList, range.from, range.to), range)}
        busy={busy}
        error={error}
        onSave={(fields, notes, edit) => void saveAllDay(fields, notes, edit)}
        onDelete={(block) => {
          setAllDaySeed(null)
          void remove([block])
        }}
        onClose={() => setAllDaySeed(null)}
      />
      <CheatSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      <UndoToast
        toast={toast}
        onUndo={() => {
          setToast(null)
          void step('undo')
        }}
        onDismiss={dismissToast}
      />
    </section>
  )
}
