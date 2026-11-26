import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ulid } from 'ulid'
import { exercises as knownExercises } from '../../shared/carmine'
import { navigate } from '../app/useRoute'
import { useEntities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button } from '../ui'
import { EntryHead, type EntryValues } from './EntryHead'
import {
  buildLiftingWorkout,
  bumpKg,
  EMPTY_SET,
  exercisesFromSets,
  lastSessionWithTitle,
  lastSetsFor,
  localInputValue,
  repeatSet,
  suggestionText,
  type ExerciseDraft,
  type SetDraft,
} from './model'
import { saveWorkout } from './saveWorkout'
import { useTrainingBlocks } from './useTrainingBlocks'

const COLS = ['reps', 'kg', 'rpe'] as const
type Col = 0 | 1 | 2

interface Cell {
  ex: number
  set: number
  col: Col
}

let keySeq = 0
const newKey = (): string => `ex-${(keySeq += 1)}`
const blankExercise = (): ExerciseDraft => ({ key: newKey(), name: '', sets: [{ ...EMPTY_SET }] })

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function LiftingEntry() {
  const now = useNow(60_000)
  const workouts = useEntities('workout')
  const goals = useEntities('goal')
  const blocks = useTrainingBlocks(now)

  const [head, setHead] = useState<EntryValues>(() => ({ title: '', start: localInputValue(Date.now()), blockKey: '', goal: '' }))
  const [rows, setRows] = useState<ExerciseDraft[]>(() => [blankExercise()])
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const gridRef = useRef<HTMLFormElement>(null)
  const pending = useRef<Cell | { nameOf: number } | null>(null)

  const history = useMemo(() => workouts.items.map((f) => f.frontmatter), [workouts.items])
  const names = useMemo(() => knownExercises(history), [history])
  const lastSession = useMemo(() => lastSessionWithTitle(history, head.title), [history, head.title])

  // Move focus after a render that added a row or exercise.
  useEffect(() => {
    const target = pending.current
    if (!target) return
    pending.current = null
    const selector =
      'nameOf' in target ? `[data-name="${target.nameOf}"]` : `[data-cell="${target.ex}:${target.set}:${target.col}"]`
    const el = gridRef.current?.querySelector<HTMLInputElement>(selector)
    el?.focus()
    el?.select()
  })

  function updateSet(ei: number, si: number, patch: Partial<SetDraft>): void {
    setRows((all) =>
      all.map((ex, i) => (i === ei ? { ...ex, sets: ex.sets.map((s, j) => (j === si ? { ...s, ...patch } : s)) } : ex)),
    )
  }

  function focusCell(cell: Cell): void {
    const el = gridRef.current?.querySelector<HTMLInputElement>(`[data-cell="${cell.ex}:${cell.set}:${cell.col}"]`)
    el?.focus()
    el?.select()
  }

  function onCellKey(e: KeyboardEvent<HTMLInputElement>, ei: number, si: number, col: Col): void {
    const exercise = rows[ei]
    const set = exercise?.sets[si]
    if (!exercise || !set) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (col < 2) return focusCell({ ex: ei, set: si, col: (col + 1) as Col })
      if (si + 1 < exercise.sets.length) return focusCell({ ex: ei, set: si + 1, col: 0 })
      pending.current = { ex: ei, set: si + 1, col: 0 }
      setRows((all) => all.map((x, i) => (i === ei ? { ...x, sets: [...x.sets, { ...EMPTY_SET }] } : x)))
    } else if (e.ctrlKey && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      pending.current = { ex: ei, set: si + 1, col }
      setRows((all) => all.map((x, i) => (i === ei ? { ...x, sets: repeatSet(x.sets, si) } : x)))
    } else if (e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      updateSet(ei, si, { kg: bumpKg(set.kg, e.key === 'ArrowUp' ? 2.5 : -2.5) })
    }
  }

  function addSet(ei: number): void {
    const count = rows[ei]?.sets.length ?? 0
    pending.current = { ex: ei, set: count, col: 0 }
    setRows((all) => all.map((x, i) => (i === ei ? { ...x, sets: [...x.sets, { ...EMPTY_SET }] } : x)))
  }

  function removeSet(ei: number, si: number): void {
    setRows((all) =>
      all.map((x, i) => (i === ei ? { ...x, sets: x.sets.length > 1 ? x.sets.filter((_, j) => j !== si) : [{ ...EMPTY_SET }] } : x)),
    )
  }

  function addExercise(): void {
    pending.current = { nameOf: rows.length }
    setRows((all) => [...all, blankExercise()])
  }

  function copyLast(): void {
    if (!lastSession) return
    setRows(exercisesFromSets(lastSession.sets, newKey))
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const training = blocks.find((b) => b.block.id === head.blockKey)
    const result = buildLiftingWorkout(
      { title: head.title, start: head.start, blockId: training?.file ? training.block.id : '', goal: head.goal, exercises: rows },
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
        setErrors([`The workout is saved, but its block could not be marked done: ${outcome.blockError}`])
      } else {
        navigate('carmine/log')
      }
    } catch (err) {
      setErrors([`The workout could not be saved: ${message(err)}`])
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="carmine-section" aria-labelledby="lift-title">
      <header className="carmine-head">
        <h1 id="lift-title">Log lifting</h1>
        <a className="carmine-back" href="#carmine/log">
          Back to log
        </a>
      </header>

      <form ref={gridRef} className="entry" onSubmit={(e) => void submit(e)} noValidate>
        <EntryHead
          sport="lifting"
          values={head}
          onChange={setHead}
          blocks={blocks}
          goals={goals.items.map((g) => g.frontmatter)}
          titleHint="Same title as last time lets you copy that session."
        />

        <div className="entry-bar">
          <Button variant="secondary" onClick={copyLast} disabled={!lastSession}>
            Copy last session
          </Button>
          <p className="screen-sub">
            Enter: next field or set. Ctrl+D: repeat set. Ctrl+Up / Down: 2.5 kg more / less.
          </p>
        </div>

        <datalist id="exercise-names">
          {names.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>

        {rows.map((exercise, ei) => {
          const hint = suggestionText(lastSetsFor(history, exercise.name))
          return (
            <fieldset key={exercise.key} className="exercise">
              <legend className="visually-hidden">Exercise {ei + 1}</legend>
              <div className="exercise-head">
                <label className="exercise-name">
                  <span className="field-label">Exercise</span>
                  <input
                    className="field-input"
                    list="exercise-names"
                    data-name={ei}
                    value={exercise.name}
                    autoComplete="off"
                    onChange={(e) => setRows((all) => all.map((x, i) => (i === ei ? { ...x, name: e.target.value } : x)))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        focusCell({ ex: ei, set: 0, col: 0 })
                      }
                    }}
                  />
                </label>
                {hint ? <p className="exercise-hint">{hint}</p> : null}
                <Button variant="quiet" onClick={() => setRows((all) => (all.length > 1 ? all.filter((_, i) => i !== ei) : [blankExercise()]))}>
                  Remove exercise
                </Button>
              </div>
              <div className="set-grid" role="group" aria-label={`Sets of ${exercise.name || `exercise ${ei + 1}`}`}>
                <div className="set-row set-head" aria-hidden="true">
                  <span className="field-label">Set</span>
                  <span className="field-label">Reps</span>
                  <span className="field-label">Weight (kg)</span>
                  <span className="field-label">RPE</span>
                  <span className="field-label">Warm-up</span>
                  <span />
                </div>
                {exercise.sets.map((set, si) => (
                  <div key={si} className="set-row" role="presentation">
                    <span className="num set-index">{si + 1}</span>
                    {COLS.map((name, col) => (
                      <input
                        key={name}
                        className="field-input num"
                        inputMode="decimal"
                        data-cell={`${ei}:${si}:${col}`}
                        aria-label={`${name === 'kg' ? 'Weight in kg' : name === 'rpe' ? 'RPE' : 'Reps'}, set ${si + 1}`}
                        value={set[name]}
                        autoComplete="off"
                        onChange={(e) => updateSet(ei, si, { [name]: e.target.value })}
                        onKeyDown={(e) => onCellKey(e, ei, si, col as Col)}
                      />
                    ))}
                    <label className="warmup">
                      <input
                        type="checkbox"
                        checked={set.warmup}
                        aria-label={`Warm-up, set ${si + 1}`}
                        onChange={(e) => updateSet(ei, si, { warmup: e.target.checked })}
                      />
                    </label>
                    <Button variant="quiet" aria-label={`Remove set ${si + 1}`} onClick={() => removeSet(ei, si)}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
              <Button variant="quiet" onClick={() => addSet(ei)}>
                Add set
              </Button>
            </fieldset>
          )
        })}

        <div>
          <Button variant="secondary" onClick={addExercise}>
            Add exercise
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
              Save workout
            </Button>
          )}
        </div>
      </form>
    </section>
  )
}
