import { useState, type CSSProperties } from 'react'
import type { PlanPreviewData } from '../../shared/plans'
import { goalVar } from '../lib/dayLine'
import { Button } from '../ui'
import { messageOf } from './hooks'
import { dayLabel, groupByDay, planHeading, rangeLabel } from './model'
import './plans.css'

export interface PlanPreviewProps {
  plan: PlanPreviewData
  goalTitle: string
  /** `goal-N` of the goal, for the colour of the rows. */
  colour: string | undefined
  /** Called after the plan was applied or discarded. */
  onDone?: (message: string) => void
}

/**
 * A generated plan as a preview (FR-ORA-33): the blocks also show on the calendar as an overlay, and nothing is
 * saved until the user applies all or the selected ones (BR-01).
 */
export function PlanPreview({ plan, goalTitle, colour, onDone }: PlanPreviewProps) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(plan.blocks.map((b) => b.id)))
  const [busy, setBusy] = useState<'all' | 'selected' | 'discard' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const groups = groupByDay(plan.blocks)

  function toggle(id: string): void {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function apply(which: 'all' | 'selected'): Promise<void> {
    setBusy(which)
    setError(null)
    try {
      const result = await window.aos.invoke('plans:apply', which === 'all' ? { planId: plan.planId } : { planId: plan.planId, draftIds: [...picked] })
      if (result.ok) onDone?.(result.message)
      else setError(result.message)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  async function discard(): Promise<void> {
    setBusy('discard')
    setError(null)
    try {
      await window.aos.invoke('plans:discard', { planId: plan.planId })
      onDone?.('Plan discarded. Nothing was added to the calendar.')
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="pl-preview" aria-label={planHeading(plan, goalTitle)} style={{ '--plan-colour': goalVar(colour) } as CSSProperties}>
      <h3 className="pl-preview-title">{planHeading(plan, goalTitle)}</h3>
      <p className="pl-hint">Shown on the calendar as dashed blocks. Nothing is saved until you apply it.</p>
      {plan.notes.length > 0 ? (
        <ul className="pl-notes">
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <div className="pl-days">
        {groups.map((g) => (
          <fieldset key={g.date} className="pl-day">
            <legend className="pl-day-name">{dayLabel(g.date)}</legend>
            {g.blocks.map((b) => (
              <label key={b.id} className="pl-block">
                <input type="checkbox" checked={picked.has(b.id)} onChange={() => toggle(b.id)} />
                <span className="pl-block-text">
                  <span className="pl-block-title">{b.title}</span>
                  <span className="pl-block-meta num">
                    {rangeLabel(b)}
                    {b.note ? `, ${b.note}` : ''}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pl-actions">
        <Button variant="primary" busy={busy === 'all'} disabled={busy !== null || plan.blocks.length === 0} onClick={() => void apply('all')}>
          Apply all
        </Button>
        <Button variant="secondary" busy={busy === 'selected'} disabled={busy !== null || picked.size === 0} onClick={() => void apply('selected')}>
          Apply selected
        </Button>
        <Button variant="quiet" busy={busy === 'discard'} disabled={busy !== null} onClick={() => void discard()}>
          Discard
        </Button>
      </div>
    </section>
  )
}
