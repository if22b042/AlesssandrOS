import { useState } from 'react'
import type { Decision } from '../../main/claudio/types'
import type { ClaudioHookProposal } from '../../main/wiring/types'
import { Button, ErrorState, Field, Skeleton } from '../ui'
import { errorMessage, useRequest } from './hooks'

type Proposal = Extract<ClaudioHookProposal, { ok: true }>

export interface DecisionsProps {
  /** 'global' or a project folder. */
  scope: string
  /** Called after any write so the graph is scanned again. */
  onChanged: () => void
}

export function Decisions({ scope, onChanged }: DecisionsProps) {
  const { load, reload } = useRequest<Decision[]>(() => window.aos.invoke('claudio:decisions', { scope }), scope)
  const [editing, setEditing] = useState<{ id?: string; when: string; action: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [proposal, setProposal] = useState<{ decisionId: string; value: Proposal } | null>(null)
  const [applied, setApplied] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)

  const done = (): void => {
    reload()
    onChanged()
  }

  async function guard(work: () => Promise<void>): Promise<void> {
    setProblem(null)
    try {
      await work()
    } catch (e) {
      setProblem(errorMessage(e).replace(/^claudio:[a-z-]+: /, ''))
    }
  }

  async function save(): Promise<void> {
    if (!editing) return
    setSaving(true)
    await guard(async () => {
      await window.aos.invoke('claudio:decision-save', {
        scope,
        decision: { ...(editing.id ? { id: editing.id } : {}), when: editing.when.trim(), action: editing.action.trim() },
      })
      setEditing(null)
      done()
    })
    setSaving(false)
  }

  async function propose(decisionId: string): Promise<void> {
    setApplied(null)
    await guard(async () => {
      const result = await window.aos.invoke('claudio:hook-propose', { decisionId, scope })
      if (result.ok) setProposal({ decisionId, value: result })
      else setProblem(result.reason)
    })
  }

  async function apply(): Promise<void> {
    if (!proposal) return
    setApplying(true)
    await guard(async () => {
      const result = await window.aos.invoke('claudio:hook-apply', { patch: proposal.value.patch, token: proposal.value.token })
      setApplied(result.written ? `Hook written to ${result.file}. A backup was made first.` : 'The hook was already there, nothing changed.')
      setProposal(null)
      onChanged()
    })
    setApplying(false)
  }

  return (
    <section className="cl-decisions" aria-labelledby="cl-decisions-title">
      <div className="cl-section-head">
        <h2 id="cl-decisions-title">Decisions</h2>
        <Button
          variant="secondary"
          onClick={() => {
            setProposal(null)
            setEditing({ when: '', action: '' })
          }}
          disabled={editing !== null}
        >
          Add a decision
        </Button>
      </div>
      <p className="cl-note">
        Decisions are written to a managed section of {scope === 'global' ? 'your global' : 'the project'} CLAUDE.md. Only that section changes, and a
        backup is made first.
      </p>

      {editing !== null ? (
        <form
          className="cl-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Field label="When" hint="The situation, for example: I ask for a new screen" value={editing.when} maxLength={500} autoFocus onChange={(e) => setEditing({ ...editing, when: e.target.value })} />
          <Field label="Claude should" hint="The action, for example: use the frontend-chain skill" value={editing.action} maxLength={500} onChange={(e) => setEditing({ ...editing, action: e.target.value })} />
          <p className="cl-note">Scope: {scope === 'global' ? 'global' : scope}</p>
          <div className="cl-row">
            <Button type="submit" variant="secondary" busy={saving} disabled={editing.when.trim() === '' || editing.action.trim() === ''}>
              Save decision
            </Button>
            <Button variant="quiet" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {problem !== null ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      {applied !== null ? (
        <p className="cl-note" role="status">
          {applied}
        </p>
      ) : null}

      {load.state === 'loading' ? (
        <div className="cl-skeleton" aria-busy="true" aria-label="Loading decisions">
          <Skeleton height="3rem" />
          <Skeleton height="3rem" />
        </div>
      ) : load.state === 'error' ? (
        <ErrorState title="Decisions did not load." detail={load.error} onRetry={reload} />
      ) : load.data.length === 0 ? (
        <p className="cl-empty">No decisions in this scope yet. A decision says when Claude should do what, and lives in CLAUDE.md.</p>
      ) : (
        <ul className="cl-decision-list">
          {load.data.map((d) => (
            <li key={d.id} className="cl-decision">
              <div className="cl-decision-text">
                <p className="cl-decision-when">When {d.when}</p>
                <p className="cl-note">Then {d.action}</p>
              </div>
              <div className="cl-row">
                <Button variant="quiet" onClick={() => setEditing({ id: d.id, when: d.when, action: d.action })}>
                  Edit
                </Button>
                <Button variant="quiet" onClick={() => void propose(d.id)}>
                  Make it a hook
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => void guard(async () => {
                    await window.aos.invoke('claudio:decision-delete', { scope, id: d.id })
                    done()
                  })}
                >
                  Delete
                </Button>
              </div>
              {proposal?.decisionId === d.id ? (
                <div className="cl-proposal">
                  <h3>This is the exact change to settings.json</h3>
                  <pre className="cl-patch" tabIndex={0}>
                    {proposal.value.preview}
                  </pre>
                  <p className="cl-note">File: {proposal.value.patch.file}. A backup is made before it is written.</p>
                  <div className="cl-row">
                    <Button variant="secondary" busy={applying} onClick={() => void apply()}>
                      Write this hook
                    </Button>
                    <Button variant="quiet" onClick={() => setProposal(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
