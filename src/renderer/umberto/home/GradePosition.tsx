import { useEffect, useState } from 'react'
import type { GradesView } from '../../../main/umberto/types'
import { gradedAverage, RESULT_STATUS_LABELS, type GradeComponent, type GradeSetup, type ResultStatus } from '../../../shared/umberto'
import { Button, Skeleton } from '../../ui'
import { errorMessage } from '../hooks'
import { needLine, visibleNeeds } from './homeModel'
import './home.css'

const STATUSES = Object.entries(RESULT_STATUS_LABELS) as [ResultStatus, string][]
const num = (value: string): number => Math.min(100, Math.max(0, Number(value) || 0))

/** What each grade still needs, with the course's parts and earlier results editable. */
export function GradePosition({ course }: { course: string }) {
  const [view, setView] = useState<GradesView | null>(null)
  const [draft, setDraft] = useState<GradeSetup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:grades', { course }).then(
      (v) => active && setView(v),
      (e: unknown) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [course])

  if (view === null) {
    return error === null ? (
      <Skeleton height="4rem" />
    ) : (
      <p className="umb-note" role="status">
        The grade position did not load. {error}
      </p>
    )
  }

  async function save(setup: GradeSetup): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setView(await window.aos.invoke('umberto:grades-save', { course, setup }))
      setDraft(null)
    } catch (e) {
      if (/another window/.test(errorMessage(e))) {
        // Show what the other window saved instead of overwriting it.
        setDraft(null)
        setView(await window.aos.invoke('umberto:grades', { course }))
        setError(errorMessage(e))
      } else setError('Not saved. Give every part a name, and make each grade threshold higher than the one before.')
    } finally {
      setBusy(false)
    }
  }

  /** Moodle's weights and grades go into the edit form; nothing is saved until the user presses Save. */
  async function fillFromMoodle(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setDraft(await window.aos.invoke('moodle:grades-fetch', { course }))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const change = (id: string, patch: (c: GradeComponent) => GradeComponent): void => {
    setDraft((d) => (d ? { ...d, components: d.components.map((c) => (c.id === id ? patch(c) : c)) } : d))
  }

  if (draft === null) {
    return (
      <div className="hm-grid">
        {view.setup.components.length === 0 ? (
          <p className="umb-note">Add the parts of the course grade to see what you need on the final.</p>
        ) : (
          <>
            {gradedAverage(view.setup) !== null ? <span>Graded so far: {gradedAverage(view.setup)}% (only the parts already graded)</span> : null}
            {visibleNeeds(view.position).map((n) => (
              <span key={n.grade}>{needLine(n)}</span>
            ))}
            {view.position.range ? (
              <span className="umb-note">
                Course result between {view.position.range.min}% and {view.position.range.max}%.
              </span>
            ) : null}
            {view.position.estimate ? <span className="umb-note">An estimate: some results are guesses or not told yet.</span> : null}
          </>
        )}
        {error !== null ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="umb-row">
          <Button variant="secondary" onClick={() => setDraft(view.setup)}>
            Edit grade parts
          </Button>
          <Button variant="secondary" busy={busy} onClick={() => void fillFromMoodle()}>
            Fill from Moodle
          </Button>
        </div>
      </div>
    )
  }

  return (
    <form
      className="hm-grid"
      onSubmit={(e) => {
        e.preventDefault()
        void save(draft)
      }}
    >
      {draft.components.map((c) => (
        <div key={c.id} className="hm-comp">
          <label>
            Part
            <input className="field-input" value={c.name} maxLength={80} onChange={(e) => change(c.id, (x) => ({ ...x, name: e.target.value }))} />
          </label>
          <label>
            Weight %
            <input className="field-input" type="number" min={0} max={100} value={c.weight} onChange={(e) => change(c.id, (x) => ({ ...x, weight: num(e.target.value) }))} />
          </label>
          <label>
            Result
            <select
              className="field-input"
              value={c.final ? 'ahead' : (c.result?.status ?? 'ahead')}
              onChange={(e) =>
                change(c.id, (x) => {
                  const { result, ...rest } = x
                  delete rest.final
                  return e.target.value === 'ahead' ? { ...rest, final: true } : { ...rest, result: { percent: result?.percent ?? 0, status: e.target.value as ResultStatus } }
                })
              }
            >
              <option value="ahead">Still ahead</option>
              {STATUSES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!c.final && c.result && c.result.status !== 'untold' ? (
            <label>
              Result %
              <input
                className="field-input"
                type="number"
                min={0}
                max={100}
                value={c.result.percent}
                onChange={(e) => change(c.id, (x) => ({ ...x, result: { percent: num(e.target.value), status: x.result?.status ?? 'known' } }))}
              />
            </label>
          ) : null}
          <Button variant="quiet" onClick={() => setDraft({ ...draft, components: draft.components.filter((x) => x.id !== c.id) })}>
            Remove
          </Button>
        </div>
      ))}
      <div className="umb-row">
        <Button variant="secondary" disabled={draft.components.length >= 10} onClick={() => setDraft({ ...draft, components: [...draft.components, { id: `c${Date.now()}`, name: '', weight: 0, final: true }] })}>
          Add a part
        </Button>
      </div>
      <div className="hm-comp">
        <label>
          ECTS credits
          <input
            className="field-input"
            type="number"
            min={0}
            max={60}
            step="0.5"
            value={draft.ects ?? ''}
            onChange={(e) => {
              const { ects, ...rest } = draft
              void ects
              setDraft(Number(e.target.value) > 0 ? { ...rest, ects: Math.min(60, Number(e.target.value)) } : rest)
            }}
          />
        </label>
      </div>
      <div className="hm-comp">
        {[4, 3, 2, 1].map((grade, i) => (
          <label key={grade}>
            Grade {grade} from %
            <input
              className="field-input"
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={draft.thresholds[i] ?? 0}
              onChange={(e) => setDraft({ ...draft, thresholds: draft.thresholds.map((t, j) => (j === i ? num(e.target.value) : t)) })}
            />
          </label>
        ))}
      </div>
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="umb-row">
        <Button type="submit" variant="primary" busy={busy}>
          Save
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
