/** Owner: B8b. Date/time phrase resolver (EN/DE/IT), Europe/Vienna, pure: `now` is passed in. */
import { addDays, isRealDate, pad, viennaNow, viennaWallClock, type ViennaNow } from './vienna'

export interface ResolvedWhen {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM */
  time?: string
  /** HH:MM, only for ranges such as `14:30-15:15`. */
  endTime?: string
  /** The day and month had passed this year, so the date rolled to next year (callers should confirm). */
  yearRolled?: boolean
}

const WEEKDAYS: Record<string, number> = {
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7,
  montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, sonnabend: 6, sonntag: 7,
  lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6, domenica: 7,
}
const MONTH_NAMES = [
  'jan january januar janner gennaio', 'feb february februar febbraio', 'mar march marz maerz marzo', 'apr april aprile', 'may mai maggio', 'jun june juni giugno',
  'jul july juli luglio', 'aug august agosto', 'sep sept september settembre', 'oct october okt oktober ottobre', 'nov november novembre', 'dec december dez dezember dicembre',
]
const MONTHS = new Map(MONTH_NAMES.flatMap((names, i) => names.split(' ').map((name) => [name, i + 1] as const)))
const NEXT_WORDS = new Set(['next', 'nachsten', 'nachster', 'nachste', 'naechsten', 'prossimo', 'prossima'])
const POST_NEXT_WORDS = new Set(['prossimo', 'prossima'])
const TODAY = new Set(['today', 'heute', 'oggi'])
const TOMORROW = new Set(['tomorrow', 'morgen', 'domani'])
const DAY_AFTER = new Set(['dopodomani', 'ubermorgen', 'uebermorgen'])
const IN_WORDS = new Set(['in', 'tra', 'fra'])
const NOON = new Set(['noon', 'mittag', 'mezzogiorno'])
/** Words that may sit in front of a date or time without carrying meaning. */
const MARKERS = new Set(['at', 'um', 'alle', 'ore', '@', 'on', 'am', 'il', 'bei', 'by'])

type Unit = 'hours' | 'days' | 'weeks'
const UNITS: Record<string, Unit> = {
  hour: 'hours', hours: 'hours', stunde: 'hours', stunden: 'hours', ora: 'hours', ore: 'hours',
  day: 'days', days: 'days', tag: 'days', tage: 'days', tagen: 'days', giorno: 'days', giorni: 'days',
  week: 'weeks', weeks: 'weeks', woche: 'weeks', wochen: 'weeks', settimana: 'weeks', settimane: 'weeks',
}

/** Lower-case, strip accents, tidy spaces around time ranges and commas. */
export function normalisePhrase(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/(\d)\s*[-–—]\s*(\d)/g, '$1-$2')
    .replace(/[,;]/g, ' ')
    .trim()
}

export function tokenise(text: string): string[] {
  return normalisePhrase(text).split(/\s+/).filter(Boolean)
}

interface State {
  date?: string
  time?: string
  endTime?: string
  yearRolled?: boolean
  /** A time written without minutes or a suffix (`7`), only trusted next to a date or marker word. */
  bareTime: boolean
  marker: boolean
}

function hhmm(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`
}

function weekdayDate(today: ViennaNow, target: number, nextWeek: boolean): string {
  if (!nextWeek) return addDays(today.date, (target - today.weekday + 7) % 7)
  // The target day in the calendar week (Mon-Sun) after the current one.
  return addDays(today.date, 7 - (today.weekday - 1) + (target - 1))
}

/** "15 dec", "dec 15th", "15. dezember 2027". Without a year, a day already past means next year. */
function monthDateAt(tokens: string[], i: number, today: ViennaNow, state: State): number {
  const dayOf = (token: string | undefined): number | null => {
    const m = /^(\d{1,2})(?:\.|st|nd|rd|th)?$/.exec(token ?? '')
    return m ? Number(m[1]) : null
  }
  const first = tokens[i] ?? ''
  const second = tokens[i + 1] ?? ''
  const day = MONTHS.has(second) ? dayOf(first) : dayOf(second)
  const month = MONTHS.get(MONTHS.has(second) ? second : first)
  if (day === null || month === undefined) return 0
  const written = /^20\d\d$/.test(tokens[i + 2] ?? '') ? Number(tokens[i + 2]) : undefined
  let year = written ?? Number(today.date.slice(0, 4))
  if (!isRealDate(year, month, day)) return 0
  let date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`
  if (written === undefined && date < today.date) {
    year += 1
    if (!isRealDate(year, month, day)) return 0
    date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`
    state.yearRolled = true
  }
  state.date = date
  return written === undefined ? 2 : 3
}

/** Parse a date at token i; returns the number of tokens used (0 = none). */
function parseDateAt(tokens: string[], i: number, today: ViennaNow, state: State): number {
  const t = tokens[i]
  if (t === undefined) return 0
  if (TODAY.has(t)) {
    state.date = today.date
    return 1
  }
  if (TOMORROW.has(t)) {
    state.date = addDays(today.date, 1)
    return 1
  }
  if (DAY_AFTER.has(t)) {
    state.date = addDays(today.date, 2)
    return 1
  }
  if (t === 'day' && tokens[i + 1] === 'after' && tokens[i + 2] === 'tomorrow') {
    state.date = addDays(today.date, 2)
    return 3
  }

  const weekday = WEEKDAYS[t]
  if (weekday !== undefined) {
    const post = tokens[i + 1]
    const next = post !== undefined && POST_NEXT_WORDS.has(post)
    state.date = weekdayDate(today, weekday, next)
    return next ? 2 : 1
  }
  if (NEXT_WORDS.has(t)) {
    const target = WEEKDAYS[tokens[i + 1] ?? '']
    if (target === undefined) return 0
    state.date = weekdayDate(today, target, true)
    return 2
  }

  if (IN_WORDS.has(t)) {
    const amountText = tokens[i + 1] ?? ''
    const unit = UNITS[tokens[i + 2] ?? '']
    if (!/^\d{1,3}$/.test(amountText) || unit === undefined) return 0
    const amount = Number(amountText)
    if (unit === 'hours') {
      if (state.time !== undefined) return 0
      const wall = viennaWallClock(today.ms + amount * 3_600_000)
      state.date = wall.date
      state.time = wall.time
    } else {
      state.date = addDays(today.date, unit === 'weeks' ? amount * 7 : amount)
    }
    return 3
  }

  const named = monthDateAt(tokens, i, today, state)
  if (named > 0) return named

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  if (iso) {
    if (!isRealDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))) return 0
    state.date = t
    return 1
  }
  const dmy = /^(\d{1,2})\.(\d{1,2})(\.)?(\d{4})?$/.exec(t)
  // `27.11` without the closing dot only counts as a date when a time follows.
  if (dmy && (dmy[3] !== undefined || dmy[4] === undefined) && (dmy[3] !== undefined || /^\d/.test(tokens[i + 1] ?? ''))) {
    const day = Number(dmy[1])
    const month = Number(dmy[2])
    let year = dmy[4] === undefined ? Number(today.date.slice(0, 4)) : Number(dmy[4])
    if (!isRealDate(year, month, day)) return 0
    let date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`
    if (dmy[4] === undefined && date < today.date) {
      year += 1
      if (!isRealDate(year, month, day)) return 0
      date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`
      state.yearRolled = true
    }
    state.date = date
    return 1
  }
  return 0
}

function clockOf(hour: number, minute: number, suffix: string | undefined): string | null {
  if (minute > 59) return null
  if (suffix === 'am' || suffix === 'pm') {
    if (hour < 1 || hour > 12) return null
    return hhmm(suffix === 'am' ? hour % 12 : (hour % 12) + 12, minute)
  }
  if (hour > 23) return null
  return hhmm(hour, minute)
}

/** Parse a time (or time range) at token i; returns the number of tokens used (0 = none). */
function parseTimeAt(tokens: string[], i: number, state: State): number {
  const t = tokens[i]
  if (t === undefined) return 0
  if (NOON.has(t)) {
    state.time = '12:00'
    return 1
  }

  const range = /^(\d{1,2})(?::(\d{2}))?(?:h|uhr)?-(\d{1,2})(?::(\d{2}))?(?:h|uhr)?$/.exec(t)
  if (range) {
    const start = clockOf(Number(range[1]), Number(range[2] ?? 0), undefined)
    const end = clockOf(Number(range[3]), Number(range[4] ?? 0), undefined)
    if (start === null || end === null) return 0
    state.time = start
    state.endTime = end
    if (!/[:hu]/.test(t)) state.bareTime = true
    return 1
  }

  const single = /^(\d{1,2})(?:[:.h](\d{2}))?(am|pm|h|uhr)?$/.exec(t)
  if (!single) return 0
  let suffix = single[3]
  let used = 1
  const following = tokens[i + 1]
  if (suffix === undefined && following !== undefined && /^(am|pm|h|uhr)$/.test(following)) {
    suffix = following
    used = 2
  }
  const time = clockOf(Number(single[1]), Number(single[2] ?? 0), suffix)
  if (time === null) return 0
  state.time = time
  if (single[2] === undefined && suffix === undefined) state.bareTime = true
  return used
}

function parseTokens(tokens: string[], today: ViennaNow, allowBareAlone: boolean): ResolvedWhen | null {
  if (tokens.length === 0) return null
  const state: State = { bareTime: false, marker: false }
  let i = 0
  while (i < tokens.length) {
    const hadDate = state.date !== undefined
    const dateLen = parseDateAt(tokens, i, today, state)
    if (dateLen > 0) {
      if (hadDate) return null
      i += dateLen
      continue
    }
    if (state.time === undefined) {
      const timeLen = parseTimeAt(tokens, i, state)
      if (timeLen > 0) {
        i += timeLen
        continue
      }
    }
    if (MARKERS.has(tokens[i] ?? '')) {
      state.marker = true
      i++
      continue
    }
    return null
  }
  if (state.date === undefined && state.time === undefined) return null
  if (state.bareTime && !state.marker && state.date === undefined && !allowBareAlone) return null

  let date = state.date
  if (date === undefined) {
    // Time only: the next moment that clock reading occurs.
    date = (state.time ?? '00:00') > today.time ? today.date : addDays(today.date, 1)
  }
  const result: ResolvedWhen = { date }
  if (state.time !== undefined) result.time = state.time
  if (state.endTime !== undefined) result.endTime = state.endTime
  if (state.yearRolled === true) result.yearRolled = true
  return result
}

/**
 * Resolve a whole phrase such as `tomorrow 7:00`, `Montag um 7`, `alle 19 domani`, `27.11.2026`, `in 3 hours`.
 * Returns null when any word is not understood. A time without a date means the next time it occurs.
 * `monday` is the nearest Monday including today; `next monday` is the Monday of the following week.
 */
export function resolveDatePhrase(phrase: string, now: string | Date): ResolvedWhen | null {
  return parseTokens(tokenise(phrase), viennaNow(now), true)
}

/** True when the tokens name a date (not only a time). */
function hasDateWord(tokens: string[], today: ViennaNow): boolean {
  const probe: State = { bareTime: false, marker: false }
  for (let i = 0; i < tokens.length; i++) {
    if (parseDateAt(tokens, i, today, probe) > 0) return true
  }
  return false
}

/** True when the phrase names a day (not only a time of day). */
export function namesDate(phrase: string, now: string | Date): boolean {
  return hasDateWord(tokenise(phrase), viennaNow(now))
}

export interface ExtractedWhen extends ResolvedWhen {
  /** Text in front of the date phrase (original case), trailing connectors such as `on`, `um` removed. */
  title: string
}

/** Split `<title> <date phrase>`: the longest trailing date phrase that resolves and names a date. */
export function extractWhen(text: string, now: string | Date): ExtractedWhen | null {
  const today = viennaNow(now)
  const raw = text.trim().split(/\s+/).filter(Boolean)
  for (let i = 1; i < raw.length; i++) {
    const tokens = tokenise(raw.slice(i).join(' '))
    const when = parseTokens(tokens, today, false)
    if (when === null || !hasDateWord(tokens, today)) continue
    const titleTokens = raw.slice(0, i)
    while (titleTokens.length > 1 && MARKERS.has(normalisePhrase(titleTokens[titleTokens.length - 1] ?? ''))) {
      titleTokens.pop()
    }
    return { ...when, title: titleTokens.join(' ') }
  }
  return null
}
