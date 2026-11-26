/** Carmine pure helpers: route, time parsing, quick fill, summaries, form to Workout mapping. No DOM, no I/O. */
import { formatPace, nextSetSuggestion, paceSecPerKm } from '../../shared/carmine'
import { workoutSchema, type Block, type LiftSet, type RunSplit, type Workout } from '../../shared/types'

// ---- route -------------------------------------------------------------------------------------

export type CarmineRoute =
  | { view: 'log'; workoutId?: string }
  | { view: 'new-lifting' }
  | { view: 'new-running' }
  | { view: 'exercise'; exercise: string }
  | { view: 'running' }

/** `#carmine/exercise/Bench%20press` -> `{ view: 'exercise', exercise: 'Bench press' }`; unknown -> log. */
export function parseCarmineRoute(hash: string): CarmineRoute {
  const parts = hash.replace(/^#\/?/, '').split('/')
  if (parts[0]?.toLowerCase() !== 'carmine') return { view: 'log' }
  const sub = parts[1]?.toLowerCase()
  if (sub === 'log' && parts[2]) return { view: 'log', workoutId: parts[2] }
  if (sub === 'new') {
    if (parts[2]?.toLowerCase() === 'lifting') return { view: 'new-lifting' }
    if (parts[2]?.toLowerCase() === 'running') return { view: 'new-running' }
    return { view: 'log' }
  }
  if (sub === 'running') return { view: 'running' }
  if (sub === 'exercise') {
    const raw = parts.slice(2).join('/')
    let exercise = raw
    try {
      exercise = decodeURIComponent(raw)
    } catch {
      // keep the raw text
    }
    return { view: 'exercise', exercise }
  }
  return { view: 'log' }
}

export function workoutHash(id: string): string {
  return `#carmine/log/${id}`
}

export function exerciseHash(name: string): string {
  return `#carmine/exercise/${encodeURIComponent(name)}`
}

// ---- numbers and time --------------------------------------------------------------------------

/** "52:30" -> 3150, "1:05:30" -> 3930; anything else (plain numbers, 60+ seconds, empty) -> null. */
export function parseDuration(text: string): number | null {
  const t = text.trim()
  const short = /^(\d{1,3}):([0-5]\d)$/.exec(t)
  const long = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(t)
  let total: number
  if (long) total = Number(long[1]) * 3600 + Number(long[2]) * 60 + Number(long[3])
  else if (short) total = Number(short[1]) * 60 + Number(short[2])
  else return null
  return total > 0 ? total : null
}

/** 3150 -> "52:30", 3930 -> "1:05:30". */
export function formatDuration(totalSec: number): string {
  const total = Math.round(totalSec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const ss = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** "82,5" or "82.5" -> 82.5; empty or not a finite number -> null. */
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  return Number(t)
}

/** Adds `delta` kg to a kg field text; empty counts as 0, never below 0, no float noise. */
export function bumpKg(text: string, delta: number): string {
  const current = text.trim() === '' ? 0 : (parseDecimal(text) ?? 0)
  return String(Math.max(0, Math.round((current + delta) * 100) / 100))
}

// ---- summaries ---------------------------------------------------------------------------------

const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

function plural(n: number, one: string, many: string): string {
  return `${intFmt.format(n)} ${n === 1 ? one : many}`
}

export function formatKm(km: number): string {
  return `${oneDecimal.format(Math.round(km * 10) / 10)} km`
}

/** "5 exercises, 18 sets, 6,450 kg": warm-ups are left out, as in the progress figures. */
export function liftingSummary(sets: LiftSet[]): string {
  const work = sets.filter((s) => s.warmup !== true)
  const names = new Set(work.map((s) => s.exercise.trim().toLowerCase()))
  const volume = work.reduce((sum, s) => sum + s.reps * s.weightKg, 0)
  return `${plural(names.size, 'exercise', 'exercises')}, ${plural(work.length, 'set', 'sets')}, ${intFmt.format(Math.round(volume))} kg`
}

/** "10.2 km, 52:30, 5:09 /km". */
export function runningSummary(splits: RunSplit[]): string {
  const km = splits.reduce((sum, s) => sum + s.distanceKm, 0)
  const sec = splits.reduce((sum, s) => sum + s.durationSec, 0)
  if (km <= 0) return 'No splits'
  return `${formatKm(km)}, ${formatDuration(sec)}, ${formatPace(sec / km)}`
}

export function workoutSummary(w: Workout): string {
  if (w.sport === 'lifting') return liftingSummary(w.sets)
  if (w.sport === 'running') return runningSummary(w.splits)
  return w.durationMin === undefined ? '' : `${intFmt.format(w.durationMin)} min`
}

export const SPORT_LABEL: Record<Workout['sport'], string> = { lifting: 'Lifting', running: 'Running', other: 'Other' }

// ---- running quick fill ------------------------------------------------------------------------

export type SplitKind = NonNullable<RunSplit['kind']>

export interface SplitDraft {
  distance: string
  time: string
  hr: string
  kind: SplitKind
}

export const SPLIT_KINDS: readonly SplitKind[] = ['steady', 'warmup', 'work', 'recovery', 'cooldown']

export const KIND_LABEL: Record<SplitKind, string> = {
  steady: 'Steady',
  warmup: 'Warm-up',
  work: 'Work',
  recovery: 'Recovery',
  cooldown: 'Cool-down',
}

/** "N x distance @ pace": 5 x 1 km @ 4:30 -> five splits of 1 km in 4:30. Null if any input is invalid. */
export function expandQuickFill(count: number, distanceKm: number, pace: string): SplitDraft[] | null {
  const paceSec = parseDuration(pace)
  if (paceSec === null || !Number.isInteger(count) || count < 1 || count > 100 || !(distanceKm > 0)) return null
  const time = formatDuration(distanceKm * paceSec)
  return Array.from({ length: count }, () => ({ distance: String(distanceKm), time, hr: '', kind: 'steady' as const }))
}

/** One split for a whole run: distance and total time. Null if invalid. */
export function singleRun(distanceKm: number, time: string): SplitDraft[] | null {
  const sec = parseDuration(time)
  if (sec === null || !(distanceKm > 0)) return null
  return [{ distance: String(distanceKm), time: formatDuration(sec), hr: '', kind: 'steady' }]
}

export interface SplitTotals {
  distanceKm: number
  durationSec: number
  /** Seconds per km, null when there is nothing to divide. */
  paceSec: number | null
}

/** Pace of one draft row (seconds per km), or null while distance or time is unusable. */
export function draftPace(row: SplitDraft): number | null {
  const km = parseDecimal(row.distance)
  const sec = parseDuration(row.time)
  if (km === null || sec === null || km <= 0) return null
  return paceSecPerKm({ distanceKm: km, durationSec: sec })
}

export function splitTotals(rows: SplitDraft[]): SplitTotals {
  let distanceKm = 0
  let durationSec = 0
  for (const row of rows) {
    const km = parseDecimal(row.distance)
    const sec = parseDuration(row.time)
    if (km === null || sec === null || km <= 0) continue
    distanceKm += km
    durationSec += sec
  }
  return { distanceKm, durationSec, paceSec: distanceKm > 0 ? durationSec / distanceKm : null }
}

// ---- lifting drafts ----------------------------------------------------------------------------

export interface SetDraft {
  reps: string
  kg: string
  rpe: string
  warmup: boolean
}

export interface ExerciseDraft {
  key: string
  name: string
  sets: SetDraft[]
}

export const EMPTY_SET: SetDraft = { reps: '', kg: '', rpe: '', warmup: false }

/** Copy of the set at `index`, inserted right after it. Out of range: repeats the last set (or adds an empty one). */
export function repeatSet(sets: SetDraft[], index: number): SetDraft[] {
  const at = Math.min(Math.max(index, 0), sets.length - 1)
  const source = sets[at]
  if (!source) return [{ ...EMPTY_SET }]
  return [...sets.slice(0, at + 1), { ...source }, ...sets.slice(at + 1)]
}

function draftFromSet(set: LiftSet): SetDraft {
  return {
    reps: String(set.reps),
    kg: String(set.weightKg),
    rpe: set.rpe === undefined ? '' : String(set.rpe),
    warmup: set.warmup === true,
  }
}

/** Sets grouped by exercise in first-seen order: the prefill of "Copy last session". */
export function exercisesFromSets(sets: LiftSet[], newKey: () => string): ExerciseDraft[] {
  const groups = new Map<string, ExerciseDraft>()
  for (const set of sets) {
    const id = set.exercise.trim().toLowerCase()
    let group = groups.get(id)
    if (!group) {
      group = { key: newKey(), name: set.exercise.trim(), sets: [] }
      groups.set(id, group)
    }
    group.sets.push(draftFromSet(set))
  }
  return [...groups.values()]
}

/** Latest lifting workout with the same title (case-insensitive), or undefined. */
export function lastSessionWithTitle(workouts: Workout[], title: string): Workout | undefined {
  const wanted = title.trim().toLowerCase()
  if (wanted === '') return undefined
  return workouts
    .filter((w) => w.sport === 'lifting' && w.title.trim().toLowerCase() === wanted)
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))[0]
}

/** Sets of one exercise from the most recent lifting workout that has it. */
export function lastSetsFor(workouts: Workout[], exercise: string): LiftSet[] {
  const wanted = exercise.trim().toLowerCase()
  if (wanted === '') return []
  const latest = workouts
    .filter((w) => w.sport === 'lifting' && w.sets.some((s) => s.exercise.trim().toLowerCase() === wanted))
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))[0]
  return latest ? latest.sets.filter((s) => s.exercise.trim().toLowerCase() === wanted) : []
}

/** Quiet hint under an exercise: what to try next from last time. Null when there is nothing to base it on. */
export function suggestionText(lastSets: LiftSet[]): string | null {
  const next = nextSetSuggestion(lastSets)
  if (next.reps === 0) return null
  return `Try ${next.reps} × ${oneDecimal.format(next.weightKg)} kg`
}

// ---- form to entity ----------------------------------------------------------------------------

export interface EntityMeta {
  id: string
  /** ISO timestamp used for created/updated (main overwrites both on write). */
  now: string
  device: string
}

export type BuildResult = { ok: true; workout: Workout } | { ok: false; errors: string[] }

interface CommonForm {
  title: string
  /** `datetime-local` value (YYYY-MM-DDTHH:mm) in the machine's local time zone. */
  start: string
  blockId: string
  goal: string
}

export interface LiftingForm extends CommonForm {
  exercises: ExerciseDraft[]
}

export interface RunningForm extends CommonForm {
  splits: SplitDraft[]
}

/** `2026-11-26T18:30` (local) -> `2026-11-26T17:30:00Z`; null if unreadable. */
export function localToIso(local: string): string | null {
  const ms = Date.parse(local)
  return Number.isNaN(ms) ? null : `${new Date(ms).toISOString().slice(0, 19)}Z`
}

/** `datetime-local` value for a point in time. */
export function localInputValue(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function baseWorkout(form: CommonForm, sport: Workout['sport'], meta: EntityMeta, errors: string[]): Workout {
  const title = form.title.trim()
  if (title === '') errors.push('Give the workout a title.')
  const start = localToIso(form.start)
  if (start === null) errors.push('Pick a start date and time.')
  const workout: Workout = {
    id: meta.id,
    type: 'workout',
    created: meta.now,
    updated: meta.now,
    device: meta.device,
    sport,
    title,
    start: start ?? meta.now,
    sets: [],
    splits: [],
    private: true,
  }
  if (form.blockId !== '') workout.blockId = form.blockId
  if (form.goal !== '') workout.goal = form.goal
  return workout
}

function finish(workout: Workout, errors: string[]): BuildResult {
  if (errors.length > 0) return { ok: false, errors }
  const parsed = workoutSchema.safeParse(workout)
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }
  return { ok: true, workout: parsed.data }
}

export function buildLiftingWorkout(form: LiftingForm, meta: EntityMeta): BuildResult {
  const errors: string[] = []
  const workout = baseWorkout(form, 'lifting', meta, errors)
  for (const exercise of form.exercises) {
    const name = exercise.name.trim()
    const filled = exercise.sets.filter((s) => s.reps.trim() !== '' || s.kg.trim() !== '' || s.rpe.trim() !== '')
    if (name === '' && filled.length === 0) continue
    if (name === '') {
      errors.push('Name every exercise that has sets.')
      continue
    }
    filled.forEach((set, i) => {
      const where = `${name}, set ${i + 1}`
      const reps = parseDecimal(set.reps)
      const kg = set.kg.trim() === '' ? 0 : parseDecimal(set.kg)
      if (reps === null || !Number.isInteger(reps) || reps < 1) {
        errors.push(`${where}: reps must be a whole number of 1 or more.`)
        return
      }
      if (kg === null || kg < 0) {
        errors.push(`${where}: kg must be 0 or more.`)
        return
      }
      const row: LiftSet = { exercise: name, reps, weightKg: kg }
      if (set.rpe.trim() !== '') {
        const rpe = parseDecimal(set.rpe)
        if (rpe === null || rpe < 1 || rpe > 10) {
          errors.push(`${where}: RPE must be between 1 and 10.`)
          return
        }
        row.rpe = rpe
      }
      if (set.warmup) row.warmup = true
      workout.sets.push(row)
    })
  }
  if (errors.length === 0 && workout.sets.length === 0) errors.push('Add at least one set.')
  return finish(workout, errors)
}

export function buildRunningWorkout(form: RunningForm, meta: EntityMeta): BuildResult {
  const errors: string[] = []
  const workout = baseWorkout(form, 'running', meta, errors)
  form.splits.forEach((row, index) => {
    if (row.distance.trim() === '' && row.time.trim() === '' && row.hr.trim() === '') return
    const where = `Split ${index + 1}`
    const km = parseDecimal(row.distance)
    const sec = parseDuration(row.time)
    if (km === null || km <= 0) {
      errors.push(`${where}: distance must be more than 0 km.`)
      return
    }
    if (sec === null) {
      errors.push(`${where}: time must look like 4:30 or 1:05:30.`)
      return
    }
    const split: RunSplit = { distanceKm: km, durationSec: sec, kind: row.kind }
    if (row.hr.trim() !== '') {
      const hr = parseDecimal(row.hr)
      if (hr === null || !Number.isInteger(hr) || hr < 1) {
        errors.push(`${where}: heart rate must be a whole number.`)
        return
      }
      split.avgHeartRate = hr
    }
    workout.splits.push(split)
  })
  if (errors.length === 0 && workout.splits.length === 0) errors.push('Add at least one split.')
  return finish(workout, errors)
}

// ---- evidence ----------------------------------------------------------------------------------

/**
 * The block to write when a workout fulfils `block` (FR-CAR-08). A virtual occurrence (`<id>@<date>`) is
 * materialised as its own block, as `concreteBlocks` expects; a real block keeps every field but its status.
 */
export function blockAsDone(block: Block, newId: string, now: string): Block {
  const done: Block = { ...block, status: 'done', updated: now }
  if (!block.id.includes('@')) return done
  const instance: Block = { ...done, id: newId, created: now, seriesId: block.seriesId ?? block.id.split('@')[0] ?? block.id }
  delete instance.recurrence
  return instance
}
