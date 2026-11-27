import { useState } from 'react'
import type { ProjectView } from '../../main/wiring/types'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { openSite, startProject, stopProject } from './actions'
import { go, type Load } from './hooks'
import { openTodoCount, projectHash, runningText, todoCountText, touchedText } from './model'
import { ProjectForm } from './ProjectForm'

export interface ProjectsProps {
  load: Load<ProjectView[]>
  reload: () => void
  nowMs: number
}

function Card({ view, nowMs, reload }: { view: ProjectView; nowMs: number; reload: () => void }) {
  const { project } = view
  const [busy, setBusy] = useState<'start' | 'stop' | 'site' | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const up = view.status === 'up'

  async function act(kind: 'start' | 'stop' | 'site'): Promise<void> {
    setBusy(kind)
    setMessage(null)
    const result = kind === 'start' ? await startProject(project.id) : kind === 'stop' ? await stopProject(project.id) : await openSite(view)
    setMessage({ ok: result.ok, text: result.message })
    setBusy(null)
    reload()
  }

  return (
    <li className="fab-card" data-ctx-label={`Project: ${project.name}`}>
      <button type="button" className="fab-card-main" onClick={() => go(projectHash(project.id))}>
        <span className="fab-card-name">{project.name}</span>
        <span className="fab-card-state" data-up={up || undefined}>
          {runningText(view)}
        </span>
        <span className="fab-card-goal">{view.statusFile?.goal || 'No goal written yet'}</span>
        <span className="fab-card-meta">{todoCountText(openTodoCount(view))}</span>
        <span className="fab-card-meta">Last touched: {touchedText(view.lastTouched, nowMs)}</span>
      </button>
      <div className="fab-card-actions">
        {project.url ? (
          <Button variant="secondary" busy={busy === 'site'} onClick={() => void act('site')}>
            {project.startCommand && !up ? 'Start and open' : 'Open site'}
          </Button>
        ) : null}
        {project.startCommand && !up ? (
          <Button variant="quiet" busy={busy === 'start'} onClick={() => void act('start')}>
            Start
          </Button>
        ) : null}
        {project.startCommand && up ? (
          <Button variant="quiet" busy={busy === 'stop'} onClick={() => void act('stop')}>
            Stop
          </Button>
        ) : null}
      </div>
      {message !== null ? (
        <p className={message.ok ? 'fab-note' : 'field-error'} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      ) : null}
    </li>
  )
}

/** The project cards and the add form. */
export function Projects({ load, reload, nowMs }: ProjectsProps) {
  const [adding, setAdding] = useState(false)

  const form = (
    <ProjectForm
      onSaved={(p) => {
        setAdding(false)
        reload()
        go(projectHash(p.id))
      }}
      onCancel={() => setAdding(false)}
    />
  )

  return (
    <section className="screen-body fab">
      <header className="screen-head fab-head">
        <div>
          <h1>Fabio</h1>
          <p className="screen-sub">Projects</p>
        </div>
        <div className="fab-row">
          <Button variant="secondary" onClick={() => go('filippo')}>
            Files
          </Button>
          {!adding ? (
            <Button variant="primary" onClick={() => setAdding(true)}>
              Add project
            </Button>
          ) : null}
        </div>
      </header>

      {adding ? form : null}

      {load.state === 'loading' ? (
        <div className="fab-grid" aria-busy="true" aria-label="Loading projects">
          {[0, 1, 2].map((i) => (
            <div key={i} className="fab-card fab-skeleton">
              <Skeleton width="60%" height="1.5rem" />
              <Skeleton width="30%" />
              <Skeleton width="90%" />
              <Skeleton width="50%" />
            </div>
          ))}
        </div>
      ) : load.state === 'error' ? (
        <ErrorState title="The projects did not load." detail={load.error} onRetry={reload} />
      ) : load.data.length === 0 ? (
        adding ? null : <EmptyState title="No projects yet. A project is a folder with an optional website." actionLabel="Add project" onAction={() => setAdding(true)} />
      ) : (
        <ul className="fab-grid">
          {load.data.map((view) => (
            <Card key={view.project.id} view={view} nowMs={nowMs} reload={reload} />
          ))}
        </ul>
      )}
    </section>
  )
}
