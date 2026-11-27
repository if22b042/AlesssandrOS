/** Builds the `/v1/workouts` payload from the Log workout form (minimal lifting and running). */
import type { LiftSet, RunSplit, WorkoutPayload } from './api'

/** "45" (minutes), "45:30" (min:sec) or "1:05:00" (h:min:sec) -> seconds, or null. */
export function parseDurationSec(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,3}(:\d{1,2}){0,2}$/.test(t)) return null
  const parts = t.split(':').map(Number)
  let sec: number
  if (parts.length === 1) sec = (parts[0] as number) * 60
  else if (parts.length === 2) sec = (parts[0] as number) * 60 + (parts[1] as number)
  else sec = (parts[0] as number) * 3600 + (parts[1] as number) * 60 + (parts[2] as number)
  if ((parts.length >= 2 && (parts[parts.length - 1] as number) > 59) || (parts.length === 3 && (parts[1] as number) > 59)) return null
  return sec > 0 ? sec : null
}

export function parseNumber(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) ? n : null
}

export interface SetRow {
  exercise: string
  reps: string
  weightKg: string
}

export type WorkoutForm =
  | { sport: 'lifting'; title: string; sets: SetRow[] }
  | { sport: 'running'; title: string; distanceKm: string; duration: string }

export type BuildResult = { ok: true; payload: WorkoutPayload } | { ok: false; message: string }

export function buildWorkout(form: WorkoutForm, start: Date): BuildResult {
  const iso = (d: Date): string => {
    const off = -d.getTimezoneOffset()
    const a = Math.abs(off)
    const p = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off < 0 ? '-' : '+'}${p(Math.floor(a / 60))}:${p(a % 60)}`
  }
  if (form.sport === 'lifting') {
    const sets: LiftSet[] = []
    for (const row of form.sets) {
      if (row.exercise.trim() === '' && row.reps.trim() === '' && row.weightKg.trim() === '') continue
      const reps = parseNumber(row.reps)
      const weight = row.weightKg.trim() === '' ? 0 : parseNumber(row.weightKg)
      if (row.exercise.trim() === '' || reps === null || !Number.isInteger(reps) || reps < 1 || weight === null || weight < 0) {
        return { ok: false, message: 'Each set needs an exercise and a whole number of reps.' }
      }
      sets.push({ exercise: row.exercise.trim(), reps, weightKg: weight })
    }
    if (sets.length === 0) return { ok: false, message: 'Add at least one set.' }
    return { ok: true, payload: { sport: 'lifting', title: form.title.trim() || 'Lifting', start: iso(start), sets } }
  }
  const km = parseNumber(form.distanceKm)
  const sec = parseDurationSec(form.duration)
  if (km === null || km <= 0) return { ok: false, message: 'Enter the distance in km.' }
  if (sec === null) return { ok: false, message: 'Enter the time as minutes or min:sec.' }
  const splits: RunSplit[] = [{ distanceKm: km, durationSec: sec }]
  return { ok: true, payload: { sport: 'running', title: form.title.trim() || 'Run', start: iso(start), durationMin: Math.max(1, Math.round(sec / 60)), splits } }
}
