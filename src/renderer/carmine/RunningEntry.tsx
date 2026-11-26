import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ulid } from 'ulid'
import { formatPace } from '../../shared/carmine'
import { navigate } from '../app/useRoute'
import { useEntities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, Field } from '../ui'
import { EntryHead, type EntryValues } from './EntryHead'
import {
  buildRunningWorkout,
  draftPace,
  expandQuickFill,
  formatDuration,
  formatKm,
  KIND_LABEL,
  localInputValue,
  parseDecimal,
  singleRun,
  SPLIT_KINDS,
  splitTotals,
  type SplitDraft,
  type SplitKind,
} from './model'
import { saveWorkout } from './saveWorkout'
import { useTrainingBlocks } from './useTrainingBlocks'

const COLS = ['distance', 'time', 'hr'] as const
type Col = 0 | 1 | 2

const EMPTY_SPLIT: SplitDraft = { distance: '', time: '', hr: '', kind: 'steady' }

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function isBlank(row: SplitDraft): boolean {
  return row.distance.trim() === '' && row.time.trim() === '' && row.hr.trim() === ''
}

export function RunningEntry() {
  const now = useNow(60_000)
  const goals = useEntities('goal')
  const blocks = useTrainingBlocks(now)

  const [head, setHead] = useState<EntryValues>(() => ({ title: 'Run', start: localInputValue(Date.now()), blockKey: '', goal: '' }))
  const [rows, setRows] = useState<SplitDraft[]>(() => [{ ...EMPTY_SPLIT }])
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  const [fillCount, setFillCount] = useState('5')
  const [fillDistance, setFillDistance] = useState('1')
  const [fillPace, setFillPace] = useState('4:30')
  const [fillError, setFillError] = useState<string | null>(null)
  const [runDistance, setRunDistance] = useState('')
  const [runTime, setRunTime] = useState('')
  const [runError, setRunError] = useState<string | null>(null)

  const formRef = useRef<HTMLFormElement>(null)
  const pending = useRef<{ row: number; col: Col } | null>(null)

  useEffect(() => {
    const target = pending.current
    if (!target) return
    pending.current = null
    const el = formRef.current?.querySelector<HTMLInputElement>(`[data-cell="${target.row}:${target.col}"]`)
    el?.focus()
    el?.select()
  })

  const totals = splitTotals(rows)

  function append(fill: SplitDraft[]): void {
    setRows((all) => [...all.filter((r) => !isBlank(r)), ...fill])
  }

  function applyQuickFill(): void {
    const count = parseDecimal(fillCount)
    const km = parseDecimal(fillDistance)
    const fill = count === null || km === null ? null : expandQuickFill(count, km, fillPace)
    if (fill === null) {
      setFillError('Use a whole count, a distance above 0 and a pace like 4:30.')
      return
    }
    setFillError(null)
    append(fill)
  }

  function applySingleRun(): void {
    const km = parseDecimal(runDistance)
    const fill = km === null ? null : singleRun(km, runTime)
    if (fill === null) {
      setRunError('Use a distance above 0 and a time like 52:30 or 1:05:30.')
      return
    }
    setRunError(null)
    append(fill)
  }

  /** Enter in a quick-fill field applies the fill instead of submitting the whole form. */
  function onEnter(e: KeyboardEvent<HTMLFieldSetElement>, apply: () => void): void {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    apply()
  }

  function update(index: number, patch: Partial<SplitDraft>): void {
    setRows((all) => all.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  function onCellKey(e: KeyboardEvent<HTMLInputElement>, ri: number, col: Col): void {
    const row = rows[ri]
    if (!row) return
    const focus = (r: number, c: Col): void => {
      const el = formRef.current?.querySelector<HTMLInputElement>(`[data-cell="${r}:${c}"]`)
      el?.focus()
      el?.select()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (col < 2) return focus(ri, (col + 1) as Col)
      if (ri + 1 < rows.length) return focus(ri + 1, 0)
      pending.current = { row: ri + 1, col: 0 }
      setRows((all) => [...all, { ...EMPTY_SPLIT }])
    } else if (e.ctrlKey && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      pending.current = { row: ri + 1, col }
      setRows((all) => [...all.slice(0, ri + 1), { ...row }, ...all.slice(ri + 1)])
    }
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const training = blocks.find((b) => b.block.id === head.blockKey)
    const result = buildRunningWorkout(
      { title: head.title, start: head.start, blockId: training?.file ? training.block.id : '', goal: head.goal, splits: rows },
      { id: ulid(), now: new Date().toISOString(), device: 'renderer' },
    )
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors([])
    setBusy(true)
    try {
      const outcome = await saveWorkout(result.workout, training ? (training.file ?? training.block) : undefined)
      if (outcome.blockError !== null) {
        setSaved(true)
        setErrors([`The run is saved, but its block could not be marked done: ${outcome.blockError}`])
      } else {
        navigate('carmine/log')
      }
    } catch (err) {
      setErrors([`The run could not be saved: ${message(err)}`])
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="carmine-section" aria-labelledby="run-title">
      <header className="carmine-head">
        <h1 id="run-title">Log run</h1>
        <a className="carmine-back" href="#carmine/log">
          Back to log
        </a>
      </header>

      <form ref={formRef} className="entry" onSubmit={(e) => void submit(e)} noValidate>
        <EntryHead sport="running" values={head} onChange={setHead} blocks={blocks} goals={goals.items.map((g) => g.frontmatter)} />

        <div className="quickfill">
          <fieldset className="quickfill-group" onKeyDown={(e) => onEnter(e, applyQuickFill)}>
            <legend className="field-label">Repeats</legend>
            <div className="quickfill-row">
              <Field label="Count" inputMode="numeric" value={fillCount} onChange={(e) => setFillCount(e.target.value)} />
              <Field label="Distance (km)" inputMode="decimal" value={fillDistance} onChange={(e) => setFillDistance(e.target.value)} />
              <Field label="Pace (min:sec per km)" value={fillPace} onChange={(e) => setFillPace(e.target.value)} error={fillError} />
              <Button variant="secondary" onClick={applyQuickFill}>
                Add repeats
              </Button>
            </div>
          </fieldset>
          <fieldset className="quickfill-group" onKeyDown={(e) => onEnter(e, applySingleRun)}>
            <legend className="field-label">Single run</legend>
            <div className="quickfill-row">
              <Field label="Distance (km)" inputMode="decimal" value={runDistance} onChange={(e) => setRunDistance(e.target.value)} />
              <Field label="Time (mm:ss or h:mm:ss)" value={runTime} onChange={(e) => setRunTime(e.target.value)} error={runError} />
              <Button variant="secondary" onClick={applySingleRun}>
                Add run
              </Button>
            </div>
          </fieldset>
        </div>

        <div className="table-wrap">
          <table className="table split-table">
            <caption className="visually-hidden">Splits</caption>
            <thead>
              <tr>
                <th scope="col">Split</th>
                <th scope="col">Distance (km)</th>
                <th scope="col">Time</th>
                <th scope="col">Avg HR (bpm)</th>
                <th scope="col">Kind</th>
                <th scope="col">Pace</th>
                <th scope="col">
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => {
                const pace = draftPace(row)
                return (
                  <tr key={ri}>
                    <td className="num">{ri + 1}</td>
                    {COLS.map((name, col) => (
                      <td key={name}>
                        <input
                          className="field-input num"
                          inputMode={name === 'time' ? 'text' : 'decimal'}
                          data-cell={`${ri}:${col}`}
                          aria-label={`${name === 'distance' ? 'Distance in km' : name === 'time' ? 'Time' : 'Average heart rate'}, split ${ri + 1}`}
                          placeholder={name === 'time' ? 'mm:ss' : undefined}
                          value={row[name]}
                          autoComplete="off"
                          onChange={(e) => update(ri, { [name]: e.target.value })}
                          onKeyDown={(e) => onCellKey(e, ri, col as Col)}
                        />
                      </td>
                    ))}
                    <td>
                      <select
                        className="field-input"
                        aria-label={`Kind, split ${ri + 1}`}
                        value={row.kind}
                        onChange={(e) => update(ri, { kind: e.target.value as SplitKind })}
                      >
                        {SPLIT_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num">{pace === null ? '' : formatPace(pace)}</td>
                    <td>
                      <Button
                        variant="quiet"
                        aria-label={`Remove split ${ri + 1}`}
                        onClick={() => setRows((all) => (all.length > 1 ? all.filter((_, i) => i !== ri) : [{ ...EMPTY_SPLIT }]))}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="num">{totals.distanceKm > 0 ? formatKm(totals.distanceKm) : ''}</td>
                <td className="num">{totals.durationSec > 0 ? formatDuration(totals.durationSec) : ''}</td>
                <td />
                <td />
                <td className="num">{totals.paceSec === null ? '' : formatPace(totals.paceSec)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        <div>
          <Button variant="quiet" onClick={() => setRows((all) => [...all, { ...EMPTY_SPLIT }])}>
            Add split
          </Button>
        </div>

        {errors.length > 0 ? (
          <ul className="entry-errors" role="alert">
            {errors.map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
        ) : null}

        <div className="entry-bar">
          {saved ? (
            <Button variant="primary" onClick={() => navigate('carmine/log')}>
              Back to log
            </Button>
          ) : (
            <Button variant="primary" type="submit" busy={busy}>
              Save run
            </Button>
          )}
        </div>
      </form>
    </section>
  )
}
