/** Owner: B8b. Command bar prompt for the local model (FR-AL-41/45) and strict parsing of its answer. */
import {
  commandBodySchema,
  needsConfirmation,
  resolveDatePhrase,
  viennaIso,
  type CommandAction,
} from '../../../shared/command'
import { isRealDate, viennaNow } from '../../../shared/command/vienna'

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const ACTIONS = [
  '- create-block: a calendar block. Fields: title, start, end (optional), durationMin (optional), kind (optional: lecture, study, training, project, game, appointment, other), goal (optional).',
  '- create-milestone: a deadline or date without a time of work. Fields: title, date, time (optional).',
  '- create-recurring: a task that repeats. Fields: title, every = {n, unit} with unit hours, days or weeks.',
  '- add-thought: a private thought or note to self. Fields: text.',
  '- add-todo: a to-do in a project. Fields: project, text.',
  '- open: open an app, project, game or file. Fields: target.',
  '- add-to-umberto: add study material or a topic to Umberto (the study helper). Fields: text.',
  '- log-workout: a finished workout. Fields: sport (lifting or running), title (optional), sets (lifting: exercise, reps, weightKg, rpe optional) or splits (running: distanceKm, durationSec).',
  '- search: search the notes and data. Fields: query.',
  '- unknown: you cannot tell what is meant. No other fields.',
]

interface Example {
  input: string
  output: Record<string, unknown>
}

/** Few-shot examples; dates stay as phrases, the program resolves them. Exported for tests. */
export const COMMAND_EXAMPLES: Example[] = [
  { input: 'run 6 km tomorrow 7:00', output: { action: 'create-block', title: 'Run 6 km', start: 'tomorrow 07:00', durationMin: 45, kind: 'training', confidence: 0.9 } },
  { input: 'dentist friday 14:30-15:15', output: { action: 'create-block', title: 'Dentist', start: 'friday 14:30', end: 'friday 15:15', kind: 'appointment', confidence: 0.95 } },
  { input: 'Abgabe Statistik am 15.12.', output: { action: 'create-milestone', title: 'Abgabe Statistik', date: '15.12.', confidence: 0.9 } },
  { input: 'scadenza progetto domani', output: { action: 'create-milestone', title: 'Scadenza progetto', date: 'tomorrow', confidence: 0.85 } },
  { input: 'water the plants every 3 days', output: { action: 'create-recurring', title: 'Water the plants', every: { n: 3, unit: 'days' }, confidence: 0.95 } },
  { input: 'jeden zweiten Tag Vokabeln wiederholen', output: { action: 'create-recurring', title: 'Vokabeln wiederholen', every: { n: 2, unit: 'days' }, confidence: 0.9 } },
  { input: 'thought: I focus better after a walk', output: { action: 'add-thought', text: 'I focus better after a walk', confidence: 0.97 } },
  { input: 'todo Carmine: add rest timer', output: { action: 'add-todo', project: 'Carmine', text: 'Add rest timer', confidence: 0.95 } },
  { input: 'apri il progetto Oracolo', output: { action: 'open', target: 'Oracolo', confidence: 0.95 } },
  { input: 'metti il capitolo 4 di analisi in Umberto', output: { action: 'add-to-umberto', text: 'capitolo 4 di analisi', confidence: 0.85 } },
  { input: 'squat 3x8 100kg @8', output: { action: 'log-workout', sport: 'lifting', sets: [{ exercise: 'Squat', reps: 8, weightKg: 100, rpe: 8 }, { exercise: 'Squat', reps: 8, weightKg: 100, rpe: 8 }, { exercise: 'Squat', reps: 8, weightKg: 100, rpe: 8 }], confidence: 0.95 } },
  { input: 'something about the thing', output: { action: 'unknown', confidence: 0.2 } },
]

/** Build the full prompt: rules, today's date, action schema in words, examples, then the command. */
export function commandPrompt(text: string, now: string | Date): string {
  const today = viennaNow(now)
  const dayName = WEEKDAY_NAMES[today.weekday - 1] ?? ''
  const lines = [
    'You turn one line typed into a command bar into exactly one JSON action. Output only the JSON object, nothing else.',
    `Today is ${dayName} ${today.date}, the time is ${today.time} (Europe/Vienna). The user writes English, German or Italian.`,
    'Choose one action:',
    ...ACTIONS,
    'Always add "confidence" (0 to 1): how sure you are about the action and its fields. Use below 0.8 when the text could mean something else.',
    'Dates: do NOT calculate dates. Copy the date phrase the user wrote together with the time, for example "tomorrow 07:00", "friday 14:30", "27.11. 09:00", "in 3 hours".',
    'Use ISO (YYYY-MM-DDTHH:MM) only when the user wrote a full date. A block needs a start with a time; "end" is a time or a date phrase with a time.',
    'If a block has no end and no length, leave both out. Keep titles short and in the language of the user.',
    'Never invent details that are not in the text. If the text is not a command, answer {"action":"unknown","confidence":0.1}.',
    '',
    'Examples:',
    ...COMMAND_EXAMPLES.map((e) => `Input: ${e.input}\nOutput: ${JSON.stringify(e.output)}`),
    '',
    `Input: ${text.trim()}\nOutput:`,
  ]
  return lines.join('\n')
}

const UNKNOWN: CommandAction = { action: 'unknown', confidence: 0, needsConfirmation: true }

/** Remove `<think>` blocks (closed, or an unfinished one at the end). */
function stripThinking(text: string): string {
  const closed = text.replace(/<think>[\s\S]*?<\/think>/gi, '')
  const open = closed.search(/<think>/i)
  return open === -1 ? closed : closed.slice(0, open)
}

/** First balanced `{...}` in the text that parses as a JSON object; tolerates code fences and chatter. */
function extractJsonObject(text: string): Record<string, unknown> | null {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0
    let inString = false
    for (let i = start; i < text.length; i++) {
      const c = text[i]
      if (inString) {
        if (c === '\\') i++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        try {
          const value: unknown = JSON.parse(text.slice(start, i + 1))
          if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
        } catch {
          // not JSON; try the next opening brace
        }
        break
      }
    }
  }
  return null
}

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/
const ISO_LOCAL = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2})(?::\d{2})?$/
const TIME_ONLY = /^\d{1,2}:\d{2}$/

/** Flags collected while resolving fields. */
interface Flags {
  /** A day-month without year had passed and rolled into next year. */
  yearRolled: boolean
}

function validClock(time: string): boolean {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time)
  return m !== null && Number(m[1]) <= 23 && Number(m[2]) <= 59
}

function validDate(date: string): boolean {
  return isRealDate(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)))
}

/** Date-time string from the model -> ISO with Vienna offset, or null. `baseDate` lets `08:00` mean that day. */
function resolveDateTime(value: unknown, now: string | Date, flags: Flags, baseDate?: string): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (ISO_WITH_OFFSET.test(v)) return validDate(v.slice(0, 10)) && validClock(v.slice(11, 16)) ? v : null
  const local = ISO_LOCAL.exec(v)
  if (local?.[1] && local[2]) return validDate(local[1]) && validClock(local[2]) ? viennaIso(local[1], local[2].padStart(5, '0')) : null
  if (TIME_ONLY.test(v) && baseDate !== undefined) return validClock(v) ? viennaIso(baseDate, v.padStart(5, '0')) : null
  const when = resolveDatePhrase(v, now)
  if (when?.time === undefined) return null
  if (when.yearRolled) flags.yearRolled = true
  return viennaIso(when.date, when.time)
}

function resolveDate(value: unknown, now: string | Date, flags: Flags): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return validDate(v) ? v : null
  const when = resolveDatePhrase(v, now)
  if (when?.yearRolled) flags.yearRolled = true
  return when?.date ?? null
}

/** Replace relative date phrases in the model's fields with concrete values. */
function resolveFields(raw: Record<string, unknown>, now: string | Date, flags: Flags): Record<string, unknown> {
  const out = { ...raw }
  if (raw.action === 'create-block') {
    const start = resolveDateTime(raw.start, now, flags)
    out.start = start ?? 'invalid'
    if (start !== null && raw.end !== undefined && raw.end !== null) {
      const end = resolveDateTime(raw.end, now, flags, start.slice(0, 10))
      // An unusable end must not slip through as a string the schema would accept; make it fail.
      out.end = end ?? 'invalid'
    }
    if (raw.end === null) delete out.end
  } else if (raw.action === 'create-milestone') {
    const date = resolveDate(raw.date, now, flags)
    out.date = date ?? 'invalid'
    if (typeof raw.time === 'string') {
      const time = TIME_ONLY.test(raw.time) ? raw.time.padStart(5, '0') : resolveDatePhrase(raw.time, now)?.time
      out.time = time !== undefined && validClock(time) ? time : 'invalid'
    }
    if (raw.time === null) delete out.time
  }
  return out
}

/**
 * Turn the raw model text into a validated action. Never throws: anything unusable becomes
 * `{action:'unknown'}` with `needsConfirmation: true`. The confirmation rule (FR-AL-42) is applied here,
 * and the model can only make it stricter.
 */
export function parseModelOutput(text: string, now: string | Date): CommandAction {
  try {
    return interpret(text, now)
  } catch {
    return UNKNOWN
  }
}

function interpret(text: string, now: string | Date): CommandAction {
  const raw = extractJsonObject(stripThinking(text))
  if (raw === null) return UNKNOWN

  const { confidence: rawConfidence, needsConfirmation: rawNeeds, ...fields } = raw
  const confidence = typeof rawConfidence === 'number' && rawConfidence >= 0 && rawConfidence <= 1 ? rawConfidence : 0.5
  const flags: Flags = { yearRolled: false }
  const body = commandBodySchema.safeParse(resolveFields(fields, now, flags))
  if (!body.success) return UNKNOWN

  const block = body.data
  if (block.action === 'create-block' && block.end !== undefined && Date.parse(block.end) <= Date.parse(block.start)) {
    return UNKNOWN
  }
  return {
    ...block,
    confidence,
    needsConfirmation: needsConfirmation(block.action, confidence) || rawNeeds === true || flags.yearRolled,
  }
}
