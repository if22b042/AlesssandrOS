import { useCallback, useState, type FormEvent, type ReactNode } from 'react'
import type { ActionResult, ProjectView } from '../../main/wiring/types'
import type { ChatSession } from '../../main/chats/types'
import { wallClock } from '../lib/clock'
import { Button, EmptyState, ErrorState, Field, Meter, Skeleton } from '../ui'
import { openSite, runAction, startProject, stopProject } from './actions'
import { errorMessage, go, useRequest, type Load } from './hooks'
import { formatDuration, matchTerms, runningText, secondsFor, touchedText, weekSoFar } from './model'
import { ProjectForm } from './ProjectForm'

const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Vienna' })
const dayLabel = (date: string): string => dayFmt.format(new Date(`${date}T12:00:00Z`))

/** Tito time for the week so far: one request per day; a day that fails counts as unknown, not zero. */
function useWeekTime(view: ProjectView | undefined, today: string): Load<{ date: string; seconds: number }[]> {
  const terms = view ? matchTerms(view.project) : []
  const key = `${view?.project.id ?? ''}|${today}|${terms.join(',')}`
  const request = useCallback(async () => {
    const days = weekSoFar(today)
    const perDay = await Promise.all(days.map((date) => window.aos.invoke('tito:segments', { date }).then((s) => secondsFor(s, terms), () => null)))
    if (perDay.every((s) => s === null)) throw new Error('Screen time is not available right now.')
    return days.map((date, i) => ({ date, seconds: perDay[i] ?? 0 }))
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- `key` carries the inputs
  return useRequest(request, key).load
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="fab-section">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

function Chats({ id, nowMs }: { id: string; nowMs: number }) {
  const { load, reload } = useRequest<ChatSession[]>(() => window.aos.invoke('projects:chats', { id }), id)
  const [problem, setProblem] = useState<string | null>(null)
  async function resume(chat: string): Promise<void> {
    setProblem(null)
    try {
      await window.aos.invoke('chats:resume', { id: chat })
    } catch (e) {
      setProblem(errorMessage(e))
    }
  }
  if (load.state === 'loading') return <Skeleton height="3rem" />
  if (load.state === 'error') return <ErrorState title="The chats did not load." detail={load.error} onRetry={reload} />
  if (load.data.length === 0) return <p className="fab-note">No Claude chats in this folder yet. Start Claude here to begin one.</p>
  return (
    <>
      <ul className="fab-chats">
        {[...load.data]
          .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
          .slice(0, 12)
          .map((c) => (
            <li key={c.id} className="fab-chat">
              <div>
                <p className="fab-chat-title">{c.summaryLine || c.firstUserText || 'Untitled chat'}</p>
                <p className="fab-note">
                  {touchedText(Date.parse(c.lastAt), nowMs)}, {c.messageCount} messages
                </p>
              </div>
              <Button variant="quiet" onClick={() => void resume(c.id)}>
                Resume
              </Button>
            </li>
          ))}
      </ul>
      {problem !== null ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </>
  )
}

export interface DashboardProps {
  id: string
  load: Load<ProjectView[]>
  reload: () => void
  nowMs: number
}

export function Dashboard({ id, load, reload, nowMs }: DashboardProps) {
  const view = load.state === 'ready' ? load.data.find((v) => v.project.id === id) : undefined
  const today = wallClock(nowMs).date
  const week = useWeekTime(view, today)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<ActionResult | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [todo, setTodo] = useState('')
  const [todoError, setTodoError] = useState<string | null>(null)

  const back = (
    <Button variant="quiet" onClick={() => go('fabio')}>
      All projects
    </Button>
  )

  if (load.state === 'loading') {
    return (
      <section className="screen-body fab" aria-busy="true">
        <Skeleton width="40%" height="3rem" />
        <Skeleton height="8rem" />
      </section>
    )
  }
  if (load.state === 'error') {
    return (
      <section className="screen-body fab">
        {back}
        <ErrorState title="The project did not load." detail={load.error} onRetry={reload} />
      </section>
    )
  }
  if (!view) {
    return (
      <section className="screen-body fab">
        {back}
        <EmptyState title="This project is not in Fabio any more." actionLabel="All projects" onAction={() => go('fabio')} />
      </section>
    )
  }

  const { project, statusFile } = view
  const up = view.status === 'up'

  async function act(kind: string, run: () => Promise<ActionResult>): Promise<void> {
    setBusy(kind)
    setResult(null)
    setResult(await run())
    setBusy(null)
    reload()
  }

  async function addTodo(e: FormEvent): Promise<void> {
    e.preventDefault()
    setTodoError(null)
    try {
      await window.aos.invoke('projects:add-todo', { id: project.id, text: todo })
      setTodo('')
      reload()
    } catch (err) {
      setTodoError(errorMessage(err).includes('invalid request') ? 'Write the to-do first.' : errorMessage(err))
    }
  }

  async function remove(): Promise<void> {
    const ok = await runAction(async () => ({ ok: await window.aos.invoke('projects:remove', { id: project.id }), message: 'Removed' }))
    if (ok.ok) {
      reload()
      go('fabio')
    } else setResult(ok)
  }

  const maxDay = week.state === 'ready' ? Math.max(1, ...week.data.map((d) => d.seconds)) : 1
  const weekTotal = week.state === 'ready' ? week.data.reduce((sum, d) => sum + d.seconds, 0) : 0

  return (
    <section className="screen-body fab">
      <header className="screen-head fab-head">
        <div>
          {back}
          <h1>{project.name}</h1>
          <p className="screen-sub">
            {runningText(view)}
            {project.url ? `, ${project.url}` : ''}
          </p>
        </div>
        <div className="fab-row">
          {project.url ? (
            <Button variant="primary" busy={busy === 'site'} onClick={() => void act('site', () => openSite(view))}>
              {project.startCommand && !up ? 'Start and open site' : 'Open site'}
            </Button>
          ) : null}
          {project.startCommand ? (
            <Button variant="secondary" busy={busy === 'run'} onClick={() => void act('run', () => (up ? stopProject(project.id) : startProject(project.id)))}>
              {up ? 'Stop' : 'Start'}
            </Button>
          ) : null}
        </div>
      </header>

      {result !== null ? (
        <p className={result.ok ? 'fab-note fab-result' : 'field-error'} role={result.ok ? 'status' : 'alert'}>
          {result.message}
        </p>
      ) : null}

      <div className="fab-actions fab-row">
        <Button variant="secondary" busy={busy === 'folder'} onClick={() => void act('folder', () => runAction(() => window.aos.invoke('projects:open-folder', { id: project.id })))}>
          Open folder
        </Button>
        <Button variant="secondary" busy={busy === 'editor'} onClick={() => void act('editor', () => runAction(() => window.aos.invoke('projects:open-editor', { id: project.id })))}>
          Open in editor
        </Button>
        <Button variant="secondary" busy={busy === 'claude'} onClick={() => void act('claude', () => runAction(() => window.aos.invoke('projects:start-claude', { id: project.id })))}>
          Start Claude here
        </Button>
        <Button variant="secondary" onClick={() => go(`filippo/${encodeURIComponent(project.id)}`)}>
          Files
        </Button>
        <Button variant="secondary" busy={busy === 'status'} onClick={() => void act('status', () => runAction(() => window.aos.invoke('projects:update-status', { id: project.id })))}>
          Update status
        </Button>
      </div>
      {busy === 'status' ? (
        <p className="fab-note" role="status">
          Claude is reading the project and writing STATUS.md. This can take a few minutes; you can leave this screen.
        </p>
      ) : null}

      <div className="fab-columns">
        <div className="fab-main">
          <Section title="Goal">
            {statusFile?.goal ? (
              <p className="lead">{statusFile.goal}</p>
            ) : (
              <p className="fab-note">{statusFile === null ? 'There is no STATUS.md yet. Update status writes one.' : 'The goal section of STATUS.md is empty.'}</p>
            )}
            {statusFile?.lastUpdated ? <p className="fab-note">STATUS.md updated: {statusFile.lastUpdated}</p> : null}
          </Section>

          <Section title="To-dos">
            {statusFile && statusFile.todos.length > 0 ? (
              <ul className="fab-list">
                {statusFile.todos.map((t, i) => (
                  <li key={i} className="fab-item" data-done={t.done || undefined}>
                    <span className="fab-item-mark" aria-hidden="true">
                      {t.done ? 'Done' : 'Open'}
                    </span>
                    <span>
                      {t.done ? <span className="visually-hidden">Done: </span> : null}
                      {t.text}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fab-note">No to-dos yet.</p>
            )}
            <form className="fab-add" onSubmit={(e) => void addTodo(e)}>
              <Field label="Add a to-do" value={todo} onChange={(e) => setTodo(e.target.value)} error={todoError} />
              <Button type="submit" variant="secondary" disabled={todo.trim() === ''}>
                Add
              </Button>
            </form>
          </Section>

          <Section title="Open">
            {statusFile && statusFile.open.length > 0 ? (
              <ul className="fab-list">
                {statusFile.open.map((t, i) => (
                  <li key={i} className="fab-item">
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fab-note">Nothing open.</p>
            )}
          </Section>

          <Section title="Recent progress">
            {statusFile && statusFile.progress.length > 0 ? (
              <ul className="fab-list">
                {statusFile.progress.map((t, i) => (
                  <li key={i} className="fab-item">
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fab-note">No progress written down yet.</p>
            )}
          </Section>
        </div>

        <aside className="fab-side">
          <Section title="Time this week">
            {week.state === 'loading' ? (
              <Skeleton height="6rem" />
            ) : week.state === 'error' ? (
              <p className="fab-note">{week.error}</p>
            ) : (
              <>
                <p className="fab-figure num">{formatDuration(weekTotal)}</p>
                <p className="fab-note">Approximate: counted from window titles that contain the folder name{project.url ? ' or the website address' : ''}.</p>
                <ul className="fab-days">
                  {week.data.map((d) => (
                    <li key={d.date} className="fab-day">
                      <span>{dayLabel(d.date)}</span>
                      <Meter label={`${dayLabel(d.date)}: ${formatDuration(d.seconds)}`} value={d.seconds} max={maxDay} />
                      <span className="num fab-day-time">{formatDuration(d.seconds)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Section>

          <Section title="Details">
            <dl className="fab-facts">
              <dt>Last touched</dt>
              <dd>{touchedText(view.lastTouched, nowMs)}</dd>
              <dt>Folder</dt>
              <dd>{project.folder}</dd>
              {project.startCommand ? (
                <>
                  <dt>Start command</dt>
                  <dd>{project.startCommand}</dd>
                </>
              ) : null}
              {project.editor ? (
                <>
                  <dt>Editor</dt>
                  <dd>{project.editor}</dd>
                </>
              ) : null}
            </dl>
            {editing ? (
              <ProjectForm
                project={project}
                onSaved={() => {
                  setEditing(false)
                  reload()
                }}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <div className="fab-row">
                <Button variant="quiet" onClick={() => setEditing(true)}>
                  Edit project
                </Button>
                {confirmRemove ? (
                  <>
                    <Button variant="secondary" onClick={() => void remove()}>
                      Remove from Fabio
                    </Button>
                    <Button variant="quiet" onClick={() => setConfirmRemove(false)}>
                      Keep
                    </Button>
                  </>
                ) : (
                  <Button variant="quiet" onClick={() => setConfirmRemove(true)}>
                    Remove
                  </Button>
                )}
              </div>
            )}
            {confirmRemove ? <p className="fab-note">Only the entry goes. The folder and its files stay where they are.</p> : null}
          </Section>

          <Section title="Claude chats">
            <Chats id={project.id} nowMs={nowMs} />
          </Section>
        </aside>
      </div>
    </section>
  )
}
