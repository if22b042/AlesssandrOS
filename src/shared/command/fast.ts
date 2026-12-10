/** Owner: B8b. Fast command parser: instant, no model. Returns null when the text must go to the local model. */
import type { LiftSet, RunSplit } from '../types'
import { extractWhen, normalisePhrase } from './dates'
import { withConfidence, type CommandAction, type CommandBody } from './schema'
import { viennaIso } from './vienna'

const CONFIDENCE = 0.95
const WORKOUT_CONFIDENCE = 0.92

type BlockKind = NonNullable<Extract<CommandBody, { action: 'create-block' }>['kind']>

const KIND_WORDS: [BlockKind, RegExp][] = [
  ['training', /\b(run|running|lauf|laufen|corsa|gym|palestra|workout|training|allenamento|swim|swimming|bike|yoga|bench|squat)\b/i],
  ['appointment', /\b(dentist|doctor|arzt|zahnarzt|termin|appointment|dentista|medico|visita)\b/i],
  ['lecture', /\b(lecture|vorlesung|lezione)\b/i],
  ['study', /\b(study|lernen|studio|studiare|exam prep)\b/i],
]

/** Titles starting with these (or containing the recurrence words) are not plain titles: the model decides. */
const NOT_PLAIN_START = /^(open|offne|apri|remind|reminder|ricord|erinner|cancel|delete|move|reschedule|verschieb|sposta|annulla|add|create|set)/i
const NOT_PLAIN_WORD = /\b(every|each|jeden|jede|jedes|ogni|maybe|perhaps|vielleicht|forse|or|oder|oppure|not|nicht|non)\b/i
const MAX_TITLE_WORDS = 6

function num(text: string): number {
  return Number(text.replace(',', '.'))
}

export function guessKind(title: string): BlockKind | undefined {
  return KIND_WORDS.find(([, re]) => re.test(title))?.[0]
}

function parseThought(text: string): CommandBody | null {
  const m = /^(?:thoughts?|gedanke|gedanken|pensiero)\s*:\s*(.+)$/is.exec(text)
  return m?.[1] ? { action: 'add-thought', text: m[1].trim() } : null
}

function parseTodo(text: string): CommandBody | null {
  const m = /^(?:to-?do|aufgabe|compito)\s+([^:]{1,40}?)\s*:\s*(.+)$/is.exec(text)
  if (!m?.[1] || !m[2]) return null
  if (m[1].trim().split(/\s+/).length > 3) return null
  return { action: 'add-todo', project: m[1].trim(), text: m[2].trim() }
}

/** `the project Oracolo`, `il progetto Oracolo`, `Oracolo project` -> `Oracolo`. */
function cleanTarget(target: string): string {
  const cleaned = target
    .replace(/^(?:(?:the|il|lo|la|l'|das|den|dem|die|der)\s+)?(?:(?:project|progetto|projekt)\s+)?/i, '')
    .replace(/\s+(?:project|progetto|projekt)$/i, '')
    .trim()
  return cleaned === '' ? target : cleaned
}

function parseOpen(text: string, now: string | Date): CommandBody | null {
  const m = /^(?:open|offne|öffne|apri)\s+(.+)$/i.exec(text)
  if (!m?.[1]) return null
  const target = cleanTarget(m[1].trim())
  if (target.split(/\s+/).length > 3) return null
  if (extractWhen(text, now) !== null) return null
  return { action: 'open', target }
}

function parseSearch(text: string): CommandBody | null {
  const m = /^(?:search|suche|cerca)\s+(?:(?:for|nach)\s+)?(.+)$/i.exec(text)
  return m?.[1] ? { action: 'search', query: m[1].trim() } : null
}

function parseLift(text: string): CommandBody | null {
  const m = /^([\p{L}][\p{L}\d .'-]{0,40}?)\s+(\d{1,2})\s*[x×]\s*(\d{1,3})\s+(\d+(?:[.,]\d+)?|bw)\s*(?:kg)?(?:\s*@\s*(\d+(?:[.,]\d+)?))?$/iu.exec(text)
  if (!m?.[1] || !m[2] || !m[3] || !m[4]) return null
  const exercise = m[1].trim()
  if (exercise.split(/\s+/).length > 3 || /^(run|running|lauf|laufen|corsa)\b/i.test(exercise)) return null
  const count = Number(m[2])
  const reps = Number(m[3])
  const weightKg = m[4].toLowerCase() === 'bw' ? 0 : num(m[4])
  const rpe = m[5] === undefined ? undefined : num(m[5])
  if (count < 1 || count > 20 || reps < 1 || weightKg > 500) return null
  if (rpe !== undefined && (rpe < 1 || rpe > 10)) return null
  const set: LiftSet = { exercise, reps, weightKg, ...(rpe === undefined ? {} : { rpe }) }
  return { action: 'log-workout', sport: 'lifting', sets: Array.from({ length: count }, () => ({ ...set })) }
}

function seconds(clock: string): number | null {
  const parts = clock.split(':').map(Number)
  if (parts.slice(1).some((part) => part > 59)) return null
  return parts.length === 3 ? (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0) : (parts[0] ?? 0) * 60 + (parts[1] ?? 0)
}

function parseRun(text: string): CommandBody | null {
  const m = /^(?:run|running|lauf|laufen|corsa)\s+(?:(\d{1,2})\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(km|k|m)\s+(\d{1,2}(?::\d{2}){1,2})$/i.exec(text)
  if (!m?.[2] || !m[3] || !m[4]) return null
  const count = m[1] === undefined ? 1 : Number(m[1])
  const distance = num(m[2])
  const distanceKm = m[3].toLowerCase() === 'm' ? distance / 1000 : distance
  const durationSec = seconds(m[4])
  if (durationSec === null) return null
  // Time per rep; reject implausible paces (so `run 10k 7:00` is not read as a 42 s/km run).
  const pace = durationSec / distanceKm
  if (count < 1 || count > 30 || distanceKm <= 0 || pace < 120 || pace > 720) return null
  const split: RunSplit = { distanceKm, durationSec, kind: count > 1 ? 'work' : 'steady' }
  return { action: 'log-workout', sport: 'running', splits: Array.from({ length: count }, () => ({ ...split })) }
}

function parseBlock(text: string, now: string | Date): { body: CommandBody; rolled: boolean } | null {
  const when = extractWhen(text, now)
  if (when?.time === undefined) return null
  const title = when.title
  if (title.split(/\s+/).length > MAX_TITLE_WORDS || /[?!:]/.test(title)) return null
  if (NOT_PLAIN_START.test(normalisePhrase(title)) || NOT_PLAIN_WORD.test(title)) return null

  const start = viennaIso(when.date, when.time)
  let end: string | undefined
  if (when.endTime !== undefined) {
    if (when.endTime <= when.time) return null
    end = viennaIso(when.date, when.endTime)
  }
  const kind = guessKind(title)
  const body: CommandBody = {
    action: 'create-block',
    title,
    start,
    ...(end === undefined ? {} : { end }),
    ...(kind === undefined ? {} : { kind }),
  }
  return { body, rolled: when.yearRolled === true }
}

/** Interpret a command without a model. Confidence is at least 0.9 for every action returned. */
export function fastParse(input: string, now: string | Date): CommandAction | null {
  const text = input.trim().replace(/\s+/g, ' ')
  if (text === '') return null

  const direct = parseThought(text) ?? parseTodo(text) ?? parseOpen(text, now) ?? parseSearch(text)
  if (direct) return withConfidence(direct, CONFIDENCE, 'fast')

  const workout = parseRun(text) ?? parseLift(text)
  if (workout) return withConfidence(workout, WORKOUT_CONFIDENCE, 'fast')

  const block = parseBlock(text, now)
  if (!block) return null
  const action = withConfidence(block.body, CONFIDENCE, 'fast')
  return block.rolled ? { ...action, needsConfirmation: true } : action
}
