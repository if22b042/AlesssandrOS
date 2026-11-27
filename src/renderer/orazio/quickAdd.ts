/** Quick add: turns one typed line into a block through the fast command parser. Pure: text and a clock in, fields out. */
import { fastParse } from '../../shared/command'
import { defaultMinutes } from './blockActions'
import { dateOf, formatIso, formatTime, minutesOf } from './dates'
import { endMinutes } from './drag'
import { dayNumber, durationLabel, KIND_LABELS, monthShortName, weekdayLabel } from './format'
import type { BlockFields } from './recurrence'

export type QuickAddResult =
  | { kind: 'empty' }
  /** A block the parser understood, with a one-line preview. */
  | { kind: 'block'; fields: BlockFields; preview: string; note?: string }
  /** Text that is not a block with a time: Enter opens the editor with it as the title. */
  | { kind: 'title'; title: string }

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "Run 6 km · Sat 28 Nov · 07:00–08:00 · Training". */
export function previewOf(fields: BlockFields): string {
  const day = dateOf(fields.start)
  const when = `${weekdayLabel(day)} ${dayNumber(day)} ${monthShortName(Number(day.slice(5, 7)))}`
  const range = `${formatTime(minutesOf(fields.start))}–${formatTime(endMinutes(fields.start, fields.end) % 1440)}`
  return `${fields.title} · ${when} · ${range} · ${KIND_LABELS[fields.kind]}`
}

export function parseQuickAdd(text: string, now: number): QuickAddResult {
  const line = text.trim().replace(/\s+/g, ' ')
  if (line === '') return { kind: 'empty' }
  const action = fastParse(line, new Date(now))
  if (action === null || action.action !== 'create-block') return { kind: 'title', title: capitalise(line) }
  const kind = action.kind ?? 'other'
  const startMs = Date.parse(action.start)
  const endMs = action.end !== undefined ? Date.parse(action.end) : startMs + (action.durationMin ?? defaultMinutes(kind)) * 60_000
  const fields: BlockFields = {
    title: capitalise(action.title),
    kind,
    start: formatIso(startMs),
    end: formatIso(endMs),
    outdoor: false,
    status: 'planned',
  }
  if (action.goal !== undefined) fields.goal = action.goal
  const length = durationLabel((endMs - startMs) / 60_000)
  const result: QuickAddResult = { kind: 'block', fields, preview: previewOf(fields) }
  if (action.needsConfirmation) result.note = 'That date is next year: check it before pressing Enter.'
  else if (action.end === undefined) result.note = `No end time, so ${length} for ${KIND_LABELS[kind].toLowerCase()}.`
  return result
}
