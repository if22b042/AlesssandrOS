import { useMemo, useState } from 'react'
import type { ClaudioSetupResponse, ClaudioWhatWouldHappen, ProjectView } from '../../main/wiring/types'
import { Button, EmptyState, ErrorState, Field, Skeleton } from '../ui'
import { Decisions } from './Decisions'
import { errorMessage, useRequest } from './hooks'
import { litFromPath, nodeDetail, wwhFailure, withContainment, shorten } from './model'
import { SetupGraph } from './SetupGraph'

function WhatWouldHappen({ scope, setup, onAnswer }: { scope: string; setup: ClaudioSetupResponse; onAnswer: (a: ClaudioWhatWouldHappen | null) => void }) {
  const [task, setTask] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ClaudioWhatWouldHappen | null>(null)
  const [failure, setFailure] = useState<{ calm: boolean; text: string } | null>(null)

  async function ask(): Promise<void> {
    const text = task.trim()
    if (text === '') return
    setBusy(true)
    setFailure(null)
    try {
      const answer = await window.aos.invoke('claudio:what-would-happen', { task: text, ...(scope === 'global' ? {} : { project: scope }) })
      setResult(answer)
      onAnswer(answer)
    } catch (e) {
      setResult(null)
      onAnswer(null)
      setFailure(wwhFailure(errorMessage(e)))
    } finally {
      setBusy(false)
    }
  }

  const labels = result ? result.path.map((id) => setup.graph.nodes.find((n) => n.id === id)?.label).filter((l): l is string => l !== undefined) : []

  return (
    <section className="cl-wwh" aria-labelledby="cl-wwh-title">
      <h2 id="cl-wwh-title">What would happen?</h2>
      <form
        className="cl-wwh-form"
        onSubmit={(e) => {
          e.preventDefault()
          void ask()
        }}
      >
        <Field label="A task you might give Claude" hint="Claude reads your setup and says which rules, skills and hooks would apply. Nothing runs." value={task} maxLength={2000} onChange={(e) => setTask(e.target.value)} />
        <Button type="submit" variant="secondary" busy={busy} disabled={task.trim() === ''}>
          Show the path
        </Button>
      </form>
      {failure !== null ? (
        <p className={failure.calm ? 'cl-note' : 'field-error'} role={failure.calm ? 'status' : 'alert'}>
          {failure.text}
        </p>
      ) : null}
      {result !== null ? (
        <div className="cl-answer" role="status">
          <p>{result.explanation}</p>
          {labels.length > 0 ? (
            <ol className="cl-path">
              {labels.map((l, i) => (
                <li key={`${i}:${l}`}>{shorten(l, 90)}</li>
              ))}
            </ol>
          ) : (
            <p className="cl-note">Nothing in your setup applies to this task.</p>
          )}
        </div>
      ) : null}
    </section>
  )
}

export function Setup() {
  const [scope, setScope] = useState('global')
  const [selected, setSelected] = useState<string | null>(null)
  const [answer, setAnswer] = useState<ClaudioWhatWouldHappen | null>(null)
  const projects = useRequest<ProjectView[]>(() => window.aos.invoke('projects:list'), 'projects')
  const { load, reload } = useRequest<ClaudioSetupResponse>(
    () => window.aos.invoke('claudio:setup', scope === 'global' ? undefined : { project: scope }),
    scope,
  )

  const setup = load.state === 'ready' ? load.data : null
  const lit = useMemo(() => (setup && answer ? litFromPath(answer.path, withContainment(setup.graph.nodes, setup.graph.edges)) : null), [setup, answer])
  const node = setup && selected !== null ? setup.graph.nodes.find((n) => n.id === selected) : undefined
  const detail = setup && node ? nodeDetail(node, setup) : null
  const folders = projects.load.state === 'ready' ? projects.load.data.map((p) => p.project) : []

  return (
    <div className="cl-setup">
      <div className="cl-toolbar">
        <label className="cl-labelled">
          <span className="field-label">Setup of</span>
          <select
            className="field-input"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value)
              setSelected(null)
              setAnswer(null)
            }}
          >
            <option value="global">Global</option>
            {folders.map((p) => (
              <option key={p.id} value={p.folder}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <p className="cl-note">
          {scope === 'global' ? 'What applies everywhere you use Claude.' : 'Global setup plus what only this project adds, marked “project”.'}
        </p>
      </div>

      {load.state === 'loading' ? (
        <div className="cl-skeleton" aria-busy="true" aria-label="Loading setup">
          <Skeleton height="3rem" width="24rem" />
          <Skeleton height="20rem" />
        </div>
      ) : load.state === 'error' ? (
        <ErrorState title="The setup did not load." detail={load.error} onRetry={reload} />
      ) : setup === null ? null : (
        <>
          {setup.graph.nodes.length > 0 ? <WhatWouldHappen key={scope} scope={scope} setup={setup} onAnswer={setAnswer} /> : null}
          {setup.graph.nodes.length === 0 ? (
            <EmptyState title="No CLAUDE.md, skills, agents or hooks found here yet." actionLabel="Scan again" onAction={reload} />
          ) : (
            <div className="cl-graph-area">
              <div className="cl-graph-main">
                <p className="cl-legend">
                  <span className="cl-key" data-kind="always" aria-hidden="true" />
                  Always applies
                  <span className="cl-key" data-kind="decides" aria-hidden="true" />
                  Claude decides
                </p>
                <SetupGraph setup={setup} answer={lit} selected={selected} onSelect={setSelected} />
              </div>
              {detail !== null ? (
                <aside className="cl-panel" aria-label="Node details">
                  <h3>{detail.title}</h3>
                  <p className="cl-note">
                    {detail.kind}, {detail.scope === 'project' ? 'project only' : 'global'}
                  </p>
                  {detail.source !== '' ? (
                    <div>
                      <p className="field-label">Source</p>
                      <p className="cl-source">{detail.source}</p>
                    </div>
                  ) : null}
                  {detail.parts.map((p) => (
                    <div key={p.label}>
                      <p className="field-label">{p.label}</p>
                      <p className="cl-text">{p.text}</p>
                    </div>
                  ))}
                  <Button variant="quiet" onClick={() => setSelected(null)}>
                    Close
                  </Button>
                </aside>
              ) : null}
            </div>
          )}
          <Decisions
            scope={scope}
            onChanged={() => {
              setAnswer(null)
              reload()
            }}
          />
        </>
      )}
    </div>
  )
}
