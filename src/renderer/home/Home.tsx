import { useMemo, useState, type CSSProperties } from 'react'
import { navigate } from '../app/useRoute'
import { taskStatus } from '../../shared/tasks'
import { countdown } from '../../shared/time'
import type { Block, RecurringTask } from '../../shared/types'
import { describeCountdown, formatClock, formatDate, formatMinutes, greeting, minutesOfDay, wallClock } from '../lib/clock'
import { dayLine, goalVar } from '../lib/dayLine'
import { allDayToday, nextBlock, todaysBlocks, toLineBlocks } from '../lib/today'
import { useEntities, type LoadState } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { Glance } from './Glance'
import './home.css'

const DAY_MS = 86_400_000
const TICK_STEP = 120

export function Home() {
  const now = useNow(1000)
  const minute = Math.floor(now / 60_000) * 60_000
  const clock = wallClock(minute)
  const blocks = useEntities('block')
  const goals = useEntities('goal')

  const all = useMemo(() => blocks.items.map((b) => b.frontmatter), [blocks.items])
  const today = useMemo(() => todaysBlocks(all, minute), [all, minute])
  // Noon of tomorrow's Vienna date keeps this DST-safe.
  const tomorrow = useMemo(() => todaysBlocks(all, Date.parse(`${clock.date}T12:00:00Z`) + DAY_MS), [all, clock.date])
  const allDay = useMemo(() => allDayToday(all, minute), [all, minute])
  const goalList = useMemo(() => goals.items.map((g) => g.frontmatter), [goals.items])
  const goalColours = useMemo(
    () => new Map(goals.items.map((g) => [g.frontmatter.id, g.frontmatter.colour] as const)),
    [goals.items],
  )

  return (
    <div className="home">
      <header className="home-head">
        <h1>{greeting(clock.hour)}, Alessandro</h1>
        <p className="screen-sub">{formatDate(minute)}</p>
        {allDay ? <p className="screen-sub">{`${allDay.free === true ? 'All day' : 'On vacation'}: ${allDay.title}`}</p> : null}
      </header>
      <div className="home-top">
        <p className="night-clock num" aria-label={`Time ${formatClock(minute)}`}>
          {formatClock(minute)}
        </p>
        <NextPanel state={blocks.state} today={today} tomorrow={tomorrow} nowMs={minute} />
      </div>
      <DaySection
        state={blocks.state}
        error={blocks.error}
        reload={blocks.reload}
        today={today}
        colours={goalColours}
        nowMs={minute}
      />
      <Glance today={clock.date} goals={goalList} blocks={all} />
      <TasksSection nowMs={minute} blocks={all} />
    </div>
  )
}

interface NextPanelProps {
  state: LoadState
  today: Block[]
  tomorrow: Block[]
  nowMs: number
}

function NextPanel({ state, today, tomorrow, nowMs }: NextPanelProps) {
  if (state === 'loading') {
    return (
      <div className="next">
        <Skeleton width="10rem" height="1rem" />
        <Skeleton width="80%" height="2rem" />
        <Skeleton width="12rem" height="4rem" />
      </div>
    )
  }
  if (state === 'error') return <p className="next-none">The next block is not available.</p>

  const upcoming = nextBlock(today, nowMs)
  const block = upcoming ?? tomorrow[0]
  if (!block) return <p className="next-none">Nothing planned tomorrow.</p>
  const left = countdown(new Date(nowMs).toISOString(), block.start)
  return (
    <div className="next">
      <p className="next-label">{upcoming ? 'Next block' : 'Tomorrow'}</p>
      <p className="next-title">{block.title}</p>
      <p className="next-time num">
        {upcoming ? 'Starts' : 'At'} {formatClock(Date.parse(block.start))}
      </p>
      <p className="next-count num">{describeCountdown(left)}</p>
      <Button variant="secondary" onClick={() => navigate('orazio')}>
        Open in Orazio
      </Button>
    </div>
  )
}

interface DaySectionProps {
  state: LoadState
  error: string | null
  reload: () => void
  today: Block[]
  colours: Map<string, string>
  nowMs: number
}

function DaySection({ state, error, reload, today, colours, nowMs }: DaySectionProps) {
  const byId = useMemo(() => new Map(today.map((b) => [b.id, b])), [today])
  const nowMin = minutesOfDay(nowMs)
  const line = useMemo(() => dayLine(toLineBlocks(today, nowMs), nowMin), [today, nowMs, nowMin])
  const ticks = useMemo(() => {
    const out: number[] = []
    for (let m = Math.ceil(line.startMin / TICK_STEP) * TICK_STEP; m <= line.endMin; m += TICK_STEP) out.push(m)
    return out
  }, [line.startMin, line.endMin])
  const span = line.endMin - line.startMin

  return (
    <section className="home-section" aria-labelledby="day-heading">
      <h2 id="day-heading">Today</h2>
      {state === 'loading' ? (
        <Skeleton height="3rem" />
      ) : state === 'error' ? (
        <ErrorState title="Today's blocks did not load." detail={error} onRetry={reload} />
      ) : today.length === 0 ? (
        <EmptyState title="Nothing planned today." actionLabel="Plan in Orazio" onAction={() => navigate('orazio')} />
      ) : (
        <div className="dayline" style={{ '--lanes': line.lanes } as CSSProperties}>
          <ul className="dayline-track">
            {line.segments.map((seg) => {
              const done = ['done', 'auto-done'].includes(byId.get(seg.id)?.status ?? '')
              const range = `${formatMinutes(seg.startMin)} to ${formatMinutes(seg.endMin)}`
              return (
                <li
                  key={seg.id}
                  className="dayline-segment"
                  data-ctx-label={seg.title}
                  data-past={seg.endMin <= nowMin || undefined}
                  data-end={seg.left > 60 || undefined}
                  tabIndex={0}
                  aria-label={`${seg.title}${done ? ', done' : ''}, ${range}`}
                  style={
                    {
                      left: `${seg.left}%`,
                      width: `${seg.width}%`,
                      '--lane': seg.lane,
                      '--segment-colour': goalVar(seg.goal ? colours.get(seg.goal) : undefined),
                    } as CSSProperties
                  }
                >
                  <span className="dayline-label" aria-hidden="true">
                    <span className="dayline-label-title">
                      {seg.title}
                      {done ? <span className="dayline-done"> Done</span> : null}
                    </span>
                    <span className="dayline-label-time num">{formatMinutes(seg.startMin)}</span>
                  </span>
                  <span className="dayline-tip" role="tooltip">
                    <span className="dayline-tip-title">{seg.title}</span>
                    <span className="num">{range}</span>
                  </span>
                </li>
              )
            })}
          </ul>
          {line.needle !== null ? <span className="dayline-needle" style={{ left: `${line.needle}%` }} aria-hidden="true" /> : null}
          <div className="dayline-axis num" aria-hidden="true">
            {ticks.map((m) => {
              const pos = ((m - line.startMin) / span) * 100
              return (
                <span key={m} className="dayline-tick" data-edge={pos < 3 ? 'start' : pos > 97 ? 'end' : undefined} style={{ left: `${pos}%` }}>
                  {formatMinutes(m)}
                </span>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

function frozenText(until: string | undefined): string {
  if (until === undefined) return 'Frozen'
  const c = wallClock(Date.parse(until))
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', weekday: 'short' }).format(new Date(until))
  return `Frozen until ${day} ${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`
}

function TasksSection({ nowMs, blocks }: { nowMs: number; blocks: Block[] }) {
  const tasks = useEntities('recurring-task')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const rows = useMemo(
    () =>
      tasks.items
        .map((file) => ({ file, status: taskStatus(file.frontmatter, blocks, new Date(nowMs).toISOString()) }))
        .sort((a, b) => Date.parse(a.status.due) - Date.parse(b.status.due)),
    [tasks.items, blocks, nowMs],
  )

  async function markDone(file: (typeof tasks.items)[number]): Promise<void> {
    const task: RecurringTask = file.frontmatter
    const stamp = new Date().toISOString()
    setBusyId(task.id)
    setFailure(null)
    try {
      await window.aos.invoke('data:write', {
        frontmatter: { ...task, lastReset: stamp, updated: stamp },
        body: file.body,
        path: file.path,
      })
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="home-section" aria-labelledby="tasks-heading">
      <h2 id="tasks-heading">Recurring tasks</h2>
      {tasks.state === 'loading' ? (
        <div className="task-skeleton">
          <Skeleton height="2.75rem" />
          <Skeleton height="2.75rem" />
        </div>
      ) : tasks.state === 'error' ? (
        <ErrorState title="Recurring tasks did not load." detail={tasks.error} onRetry={tasks.reload} />
      ) : tasks.state === 'empty' ? (
        <EmptyState title="No recurring tasks yet." actionLabel="Add one in Orazio" onAction={() => navigate('orazio')} />
      ) : (
        <>
          <ul className="tasks">
            {rows.map(({ file, status }) => {
              return (
                <li key={file.frontmatter.id} className="task" data-ctx-label={file.frontmatter.title} data-frozen={status.state === 'frozen' || undefined}>
                  <span className="task-title">{file.frontmatter.title}</span>
                  <span className="task-left num" data-due={status.state === 'due' || undefined}>
                    {status.state === 'frozen' ? frozenText(status.awayUntil) : status.state === 'due' ? 'Due' : describeCountdown(status.countdown)}
                  </span>
                  <Button
                    variant="secondary"
                    busy={busyId === file.frontmatter.id}
                    onClick={() => void markDone(file)}
                    aria-label={`Done: ${file.frontmatter.title}`}
                  >
                    Done
                  </Button>
                </li>
              )
            })}
          </ul>
          {failure !== null ? (
            <p className="task-error" role="alert">
              {failure}
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}
