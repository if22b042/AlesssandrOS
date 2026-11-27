import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { concreteBlocks } from '../../shared/rituals'
import { groupsOf, NO_GROUP } from '../../shared/tasks'
import type { Block, EntityFile, Milestone, RecurringTask } from '../../shared/types'
import { useEntities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Segmented, Skeleton } from '../ui'
import { BlockEditor, type EditorSeed } from './BlockEditor'
import { applyPlan, baseFields, errorMessage, newId, replay, writeEntity, type Stored } from './data'
import { dateOf, formatTime, minutesOf, weekDates } from './dates'
import { snap, timesOfSpan, type DaySpan, type Times } from './drag'
import { rangeLabels, weekdayName } from './format'
import { goalProgress } from './grids'
import { ConstraintsPanel, GoalsPanel } from './Panels'
import { TasksPanel } from './TasksPanel'
import { TaskDragChip } from './TaskDragChip'
import { planDrop, resetOnDone, taskBlockFields, taskMinutes } from './tasks'
import { useTaskDrag } from './useTaskDrag'
import { fieldsOf, planDelete, planEdit, type BlockFields, type EditPlan, type Scope } from './recurrence'
import { formatOrazioHash, parseOrazioHash, shiftRoute, visibleRange, VIEWS, type OrazioRoute, type View } from './route'
import { ScopeDialog } from './ScopeDialog'
import { FeedbackForm, ImportCis, MilestoneForm } from './SideForms'
import { emptyStack, record, redo, undo, type UndoStack } from './undo'
import { ghostBlocks, PlansPanel, usePlanPreviews } from '../plans'
import { MonthView } from './MonthView'
import { WeekGrid } from './WeekGrid'
import { YearView } from './YearView'
import './orazio.css'

type PanelId = 'goals' | 'tasks' | 'constraints' | 'plans'

type Aside =
  | { kind: 'block'; key: string; seed: EditorSeed }
  | { kind: 'milestone'; existing: EntityFile<Milestone> | null }
  | { kind: 'feedback'; target: string; about: string }
  | { kind: 'import' }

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
  const [draft, setDraft] = useState<DaySpan | null>(null)
  const [stack, setStack] = useState<UndoStack<Stored>>(emptyStack)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scopeAsk, setScopeAsk] = useState<{ action: string; resolve: (scope: Scope | null) => void } | null>(null)
  const [counter, setCounter] = useState(0)
  const [taskNote, setTaskNote] = useState<{ tone: 'ok' | 'warn' | 'refused'; text: string } | null>(null)

  const blockList = useMemo(() => blocks.items.map((f) => f.frontmatter), [blocks.items])
  const files = useMemo(() => new Map<string, Stored>(blocks.items.map((f) => [f.frontmatter.id, f as Stored])), [blocks.items])
  const goalList = useMemo(() => goals.items.map((f) => f.frontmatter), [goals.items])
  const milestoneList = useMemo(() => milestones.items.map((f) => f.frontmatter), [milestones.items])
  const constraintList = useMemo(() => constraints.items.map((f) => f.frontmatter), [constraints.items])
  const taskList = useMemo(() => tasks.items.map((f) => f.frontmatter), [tasks.items])
  const groupNames = useMemo(() => groupsOf(taskList).filter((g) => g !== NO_GROUP), [taskList])
  const colours = useMemo(() => new Map(goalList.map((g) => [g.id, g.colour])), [goalList])

  const range = useMemo(() => visibleRange(route), [route])
  const concrete = useMemo(() => concreteBlocks(blockList, range.from, range.to), [blockList, range])
  const thisWeek = useMemo(() => {
    const days = weekDates(today)
    return goalProgress(blockList, days[0] ?? today, days[6] ?? today)
  }, [blockList, today])

  const go = useCallback((next: OrazioRoute) => {
    window.location.hash = formatOrazioHash(next)
  }, [])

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

  async function run(label: string, plan: EditPlan, notes?: string): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const edit = await applyPlan(label, plan, files, notes)
      setStack((s) => record(s, edit))
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  /** Saves a new block (target null) or an edit/move of a shown one; asks the scope for repeating blocks. */
  async function save(target: Block | null, fields: BlockFields, notes: string | undefined, action: string): Promise<boolean> {
    if (target === null) {
      const block: Block = { ...baseFields(), type: 'block', source: 'manual', ...fields }
      return run('Create block', { put: [block], remove: [] }, notes)
    }
    const series = seriesOf(target)
    let scope: Scope = 'this'
    if (series) {
      const chosen = await askScope(action)
      if (chosen === null) return false
      scope = chosen
    }
    const ok = await run('Edit block', planEdit({ target, series, fields, scope, newId }), notes ?? notesOf(target))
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
    if (!(await run('Schedule task', { put: [block], remove: [] }))) return 'The block could not be saved.'
    setTaskNote(plan.warning ? { tone: 'warn', text: plan.warning } : { tone: 'ok', text: `${task.title} is in the calendar on ${weekdayName(date)} at ${formatTime(startMin)}.` })
    return null
  }

  async function move(block: Block, times: Times): Promise<void> {
    await save(block, { ...fieldsOf(block), ...times }, undefined, 'Move')
  }

  async function remove(target: Block): Promise<void> {
    const series = seriesOf(target)
    let scope: Scope = 'this'
    if (series) {
      const chosen = await askScope('Delete')
      if (chosen === null) return
      scope = chosen
    }
    if (await run('Delete block', planDelete({ target, series, scope }))) setAside(null)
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

  function openBlock(block: Block): void {
    const series = seriesOf(block)
    const fields = fieldsOf(block)
    if (series?.recurrence) fields.recurrence = series.recurrence
    setError(null)
    setAside({ kind: 'block', key: block.id, seed: { target: block, fields, notes: notesOf(block) } })
  }

  function openNew(span: DaySpan): void {
    const times = timesOfSpan(span)
    const fields: BlockFields = { title: '', kind: 'other', outdoor: false, status: 'planned', ...times }
    setError(null)
    setCounter((n) => n + 1)
    setAside({ kind: 'block', key: `new-${counter}`, seed: { target: null, fields, notes: '' } })
  }

  function newBlock(): void {
    const date = route.view === 'day' || route.view === 'week' ? (range.from <= today && today <= range.to ? today : route.date) : today
    const startMin = Math.min(22 * 60, Math.max(6 * 60, Math.ceil(snap(minutesOf(now)) / 60) * 60))
    openNew({ date, startMin, endMin: startMin + 60 })
  }

  function feedbackOnBlock(block: Block): void {
    setAside({ kind: 'feedback', target: block.seriesId ?? block.id, about: `"${block.title}"` })
  }

  // ---- keyboard ---------------------------------------------------------------------------------

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (scopeAsk) return
      if (e.key === 'Escape' && aside) {
        setAside(null)
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        void step('undo')
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault()
        void step('redo')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ---- render -----------------------------------------------------------------------------------

  const labels = rangeLabels(route)
  const dates = route.view === 'day' ? [route.date] : weekDates(route.date)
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
            constraints={constraintList}
            milestones={milestoneList}
            planGhosts={planGhosts}
            taskGhost={taskGhost}
            selectedId={selectedId}
            draft={draft}
            onCreate={openNew}
            onOpen={openBlock}
            onChange={(block, times) => void move(block, times)}
            onOpenDay={(date) => go({ view: 'day', date })}
            onOpenMilestone={(m) => {
              const file = milestones.items.find((f) => f.frontmatter.id === m.id)
              if (file) setAside({ kind: 'milestone', existing: file })
            }}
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
          seed={aside.seed}
          goals={goalList}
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
          {...(target ? { onDelete: () => void remove(target), onFeedback: () => feedbackOnBlock(target) } : {})}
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
      <header className="orazio-head">
        <div className="screen-head">
          <h1>Orazio</h1>
          <p className="screen-sub">Calendar</p>
        </div>
        <div className="orazio-actions">
          <Button variant="quiet" onClick={() => setAside({ kind: 'import' })}>
            Import CIS timetable
          </Button>
          <Button variant="quiet" onClick={() => setAside({ kind: 'feedback', target: 'schedule', about: 'the schedule' })}>
            Feedback on the schedule
          </Button>
          <Button variant="secondary" onClick={() => setAside({ kind: 'milestone', existing: null })}>
            New milestone
          </Button>
          <Button variant={editing ? 'secondary' : 'primary'} onClick={newBlock}>
            New block
          </Button>
        </div>
      </header>

      <div className="orazio-bar">
        <div className="orazio-nav" role="group" aria-label="Move through time">
          <Button variant="secondary" onClick={() => go(shiftRoute(route, -1))}>
            Previous
          </Button>
          <Button variant="secondary" onClick={() => go({ view: route.view, date: today })}>
            Today
          </Button>
          <Button variant="secondary" onClick={() => go(shiftRoute(route, 1))}>
            Next
          </Button>
        </div>
        <div className="orazio-range">
          <h2 className="orazio-title num">{labels.title}</h2>
          <p className="screen-sub">{labels.sub}</p>
        </div>
        <Segmented label="View" options={VIEW_OPTIONS} value={route.view} onChange={(view) => go({ view, date: route.date })} />
        <div className="orazio-undo" role="group" aria-label="History">
          <Button variant="quiet" disabled={stack.past.length === 0} onClick={() => void step('undo')} title="Ctrl+Z">
            Undo
          </Button>
          <Button variant="quiet" disabled={stack.future.length === 0} onClick={() => void step('redo')} title="Ctrl+Y">
            Redo
          </Button>
        </div>
      </div>

      {error && aside?.kind !== 'block' ? (
        <p className="field-error" role="alert">
          {error}
        </p>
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
    </section>
  )
}
