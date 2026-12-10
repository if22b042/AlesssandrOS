/**
 * Quick add: turns one typed line into a block without a model. The day, the time and the length may stand anywhere in
 * the line; what is left is the title. Pure: text and a clock in, fields out.
 */
import { guessKind, namesDate, resolveDatePhrase } from '../../shared/command'
import { defaultMinutes } from './blockActions'
import { addDays, dateOf, formatIso, formatTime, isoAt, minutesOf, parseClock } from './dates'
import { endMinutes } from './drag'
import { dayNumber, durationLabel, KIND_LABELS, monthShortName, weekdayLabel } from './format'
import type { BlockFields } from './recurrence'

export type QuickAddResult =
  | { kind: 'empty' }
  /** A block the parser understood, with a one-line preview. */
  | { kind: 'block'; fields: BlockFields; preview: string; note?: string }
  /** No time, or no title: Enter opens the editor with what was understood. */
  | { kind: 'title'; title: string; date?: string; startMin?: number }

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

const MARKER = '(?:at|um|alle|ore|@)'
// The space belongs to am/pm: alone it would be swallowed and glue the range to the next word.
const CLOCK = '(\\d{1,2}(?:[:.]\\d{2})?)(?:\\s*(am|pm))?'
const RANGE = new RegExp(`(?<![\\d.:-])${CLOCK}\\s*(?:-|–|\\bto\\b|\\bbis\\b|\\buntil\\b|\\btill\\b)\\s*${CLOCK}(?![\\d.:-])`, 'i')
const LENGTHS = [
  /(?<!\S)(?:for|für)\s+(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|std|m|min|mins|minutes?)(?!\S)/i,
  /(?<!\S)(?<!\b(?:in|tra|fra)\s)(\d+)\s*(min|mins|minutes)(?!\S)/i,
  /(?<!\S)(?<!\b(?:in|tra|fra)\s)([1-5](?:[.,]\d+)?)\s*(h|hrs?|hours?)(?!\S)/i,
]
/** A time nobody could mean as a plain number. */
const EXPLICIT = new RegExp(`\\d:\\d\\d|\\d(?:h|uhr)(?!\\S)|^${MARKER}\\s*\\d|noon|mittag|mezzogiorno`, 'i')
const LOOSE = /^(?:at|um|alle|ore|@|on|am|il|from|von|dalle|-|,)$/i

interface Reading {
  title: string
  date?: string
  time?: string
  endTime?: string
  minutes?: number
  /** What was assumed, to say it before Enter. */
  notes: string[]
}

/** "5" in "at 5" or "2-4" means the afternoon; "05:00" and "5am" are taken as written. */
function afternoon(minutes: number, written: string): number {
  return !/[:.]|^0/.test(written) && minutes >= 60 && minutes < 7 * 60 ? minutes + 12 * 60 : minutes
}

/** Rewrites ranges, am/pm and "at 5" to 24-hour clock times, and takes the length out of the line. */
function tidy(line: string): { line: string; minutes?: number; notes: string[] } {
  const notes: string[] = []
  let out = line
  let minutes: number | undefined
  for (const pattern of LENGTHS) {
    const m = pattern.exec(out)
    if (!m?.[1] || !m[2]) continue
    const n = Number(m[1].replace(',', '.'))
    minutes = Math.round(/^m/i.test(m[2]) ? n : n * 60)
    out = `${out.slice(0, m.index)} ${out.slice(m.index + m[0].length)}`
    break
  }
  const read = (clock: string, suffix: string | undefined): number => parseClock(`${clock}${suffix ?? ''}`)
  out = out.replace(RANGE, (all, a: string, aSuffix: string | undefined, b: string, bSuffix: string | undefined) => {
    let end = read(b, bSuffix)
    let start = read(a, aSuffix)
    if (aSuffix === undefined && bSuffix !== undefined) {
      const same = read(a, bSuffix)
      start = same < end ? same : start
    } else if (aSuffix === undefined) {
      const shifted = afternoon(start, a)
      if (shifted !== start) {
        start = shifted
        if (end <= 12 * 60) end += 12 * 60
        notes.push(`Read ${a} as ${formatTime(start)}.`)
      }
    }
    if (Number.isNaN(start) || Number.isNaN(end) || start >= 24 * 60) return all
    return `${formatTime(start)}-${formatTime(end % (24 * 60))}`
  })
  out = out.replace(/(?<![\d.:-])(\d{1,2}(?:[:.]\d{2})?)\s*(am|pm)(?!\w)/gi, (all, clock: string, suffix: string) => {
    const at = read(clock, suffix)
    return Number.isNaN(at) ? all : formatTime(at)
  })
  // "dinner 20.00": a dot counts as the colon only for a two-digit hour on a quarter closing the line, so a version or a price stays text.
  out = out.replace(/(?<!\S)(1[3-9]|2[0-3])\.(00|15|30|45)$/, '$1:$2')
  out = out.replace(new RegExp(`(?<!\\S)(${MARKER})\\s*(\\d{1,2})(?!\\S)`, 'gi'), (all, marker: string, hour: string) => {
    const at = parseClock(hour)
    if (Number.isNaN(at) || at >= 24 * 60) return all
    const shifted = afternoon(at, hour)
    if (shifted !== at) notes.push(`Read ${hour} as ${formatTime(shifted)}.`)
    return `${marker} ${formatTime(shifted)}`
  })
  return { line: out.trim().replace(/\s+/g, ' '), ...(minutes === undefined ? {} : { minutes }), notes }
}

/** Takes every day and time phrase out of the line; what stays is the title. */
function read(line: string, now: Date): Reading {
  const tidied = tidy(line)
  const words = tidied.line.split(' ').filter(Boolean)
  const reading: Reading = { title: '', notes: tidied.notes, ...(tidied.minutes === undefined ? {} : { minutes: tidied.minutes }) }
  const title: string[] = []
  let timeDate: string | undefined
  let yearRolled = false
  let i = 0
  while (i < words.length) {
    let used = 0
    for (let j = words.length; j > i; j--) {
      const phrase = words.slice(i, j).join(' ')
      const when = resolveDatePhrase(phrase, now)
      if (!when) continue
      const dated = namesDate(phrase, now)
      // A bare number is a time only after its day ("tomorrow 18"), never before it ("chapter 5 tomorrow").
      if (!EXPLICIT.test(phrase) && (!dated || (when.time !== undefined && /^\d{1,2}$/.test(words[i] ?? '')))) continue
      if ((dated && reading.date !== undefined) || (when.time !== undefined && reading.time !== undefined)) continue
      if (dated) reading.date = when.date
      if (when.time !== undefined) {
        reading.time = when.time
        timeDate = when.date
        if (when.endTime !== undefined) reading.endTime = when.endTime
      }
      yearRolled ||= when.yearRolled === true
      used = j - i
      break
    }
    if (used === 0) title.push(words[i] ?? '')
    i += used || 1
  }
  while (title.length > 0 && (reading.date !== undefined || reading.time !== undefined) && LOOSE.test(title[title.length - 1] ?? '')) title.pop()
  while (title.length > 1 && (reading.date !== undefined || reading.time !== undefined) && LOOSE.test(title[0] ?? '')) title.shift()
  reading.title = capitalise(title.join(' '))
  if (reading.date === undefined && timeDate !== undefined) reading.notes.push('time-only')
  if (reading.date === undefined && timeDate !== undefined) reading.date = timeDate
  if (yearRolled) reading.notes.push('That date is next year: check it before pressing Enter.')
  return reading
}

/** `defaultDate` is the day on screen (day view): a time without a day goes there. */
export function parseQuickAdd(text: string, now: number, defaultDate?: string): QuickAddResult {
  const line = text.trim().replace(/\s+/g, ' ')
  if (line === '') return { kind: 'empty' }
  const reading = read(line, new Date(now))
  const timeOnly = reading.notes.includes('time-only')
  const notes = reading.notes.filter((n) => n !== 'time-only')
  const date = timeOnly && defaultDate !== undefined ? defaultDate : reading.date
  if (date === undefined) return { kind: 'title', title: capitalise(line) }
  if (reading.time === undefined) return { kind: 'title', title: reading.title, date }
  const startMin = parseClock(reading.time)
  if (reading.title === '') return { kind: 'title', title: '', date, startMin }

  const kind = guessKind(reading.title) ?? 'other'
  const start = isoAt(date, startMin)
  let end: string
  if (reading.endTime !== undefined) {
    const endMin = parseClock(reading.endTime)
    end = isoAt(endMin > startMin ? date : addDays(date, 1), endMin)
    if (endMin > 0 && endMin <= startMin) notes.push('Ends the next day.')
  } else {
    const minutes = reading.minutes ?? defaultMinutes(kind)
    end = formatIso(Date.parse(start) + minutes * 60_000)
    if (reading.minutes === undefined) notes.push(`No end time, so ${durationLabel(minutes)} for ${KIND_LABELS[kind].toLowerCase()}.`)
  }
  const fields: BlockFields = { title: reading.title, kind, start, end, outdoor: false, status: 'planned' }
  return { kind: 'block', fields, preview: previewOf(fields), ...(notes.length > 0 ? { note: notes.join(' ') } : {}) }
}
