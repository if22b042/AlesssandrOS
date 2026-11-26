/** FR-ORA-20: parse a CIS .ics export into individual, Vienna-localised occurrences. */
import ICAL from 'ical.js'

export interface IcsEvent {
  /** UID of the occurrence: `<UID>` or `<UID>#<start ISO>` for a recurring series. */
  uid: string
  summary: string
  /** ISO 8601 with the Europe/Vienna offset. */
  start: string
  end: string
  location?: string
  description?: string
  categories: string[]
  /** Raw STATUS value, e.g. `CANCELLED`. */
  status?: string
  /** Original slot of an overridden instance (RECURRENCE-ID). */
  recurrenceId?: string
}

/**
 * Plain array plus the number of all-day events dropped while parsing.
 * The counter is non-enumerable so the result still behaves like an array.
 */
export interface IcsParseResult extends Array<IcsEvent> {
  readonly skipped: number
}

const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000
const MAX_OCCURRENCES = 5_000

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

interface ViennaParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function viennaParts(ms: number): ViennaParts {
  const values = new Map<string, number>()
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') values.set(part.type, Number(part.value))
  }
  const get = (type: string): number => values.get(type) ?? 0
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  }
}

function offsetMinutes(ms: number): number {
  const p = viennaParts(ms)
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((wallAsUtc - Math.floor(ms / 1000) * 1000) / 60_000)
}

function iso(offset: number, p: ViennaParts): string {
  const sign = offset < 0 ? '-' : '+'
  const absolute = Math.abs(offset)
  return (
    `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}` +
    `T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
    `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  )
}

/** Instant → ISO string with the Vienna offset in effect at that instant. */
function fromInstant(ms: number): string {
  return iso(offsetMinutes(ms), viennaParts(ms))
}

/** Wall-clock time → ISO string; the offset is resolved in Vienna (including DST shifts). */
function fromWall(time: ICAL.Time): string {
  const target = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second)
  let ms = target
  for (let i = 0; i < 4; i++) ms = target - offsetMinutes(ms) * 60_000
  return fromInstant(ms)
}

/** `null` for date-only (all-day) values, which this importer does not create blocks for. */
function toIso(time: ICAL.Time | undefined | null): string | null {
  if (!time || time.isDate) return null
  const zone = time.zone?.tzid
  if (!zone || zone === 'floating' || zone === 'local') return fromWall(time)
  return fromInstant(time.toJSDate().getTime())
}

function text(component: ICAL.Component, name: string): string | undefined {
  const value = component.getFirstPropertyValue(name)
  if (value === null || value === undefined) return undefined
  const result = String(value)
  return result === '' ? undefined : result
}

function eventFrom(
  uid: string,
  component: ICAL.Component,
  start: string,
  end: string,
  recurring: boolean,
  identity: string,
  recurrenceId?: string,
): IcsEvent {
  const categories = component
    .getAllProperties('categories')
    .flatMap((property) => property.getValues().map((value) => String(value)))
    .filter((value) => value !== '')
  const event: IcsEvent = {
    uid: recurring ? `${uid}#${identity}` : uid,
    summary: text(component, 'summary') ?? '',
    start,
    end,
    categories,
  }
  const location = text(component, 'location')
  const description = text(component, 'description')
  const status = text(component, 'status')
  if (location !== undefined) event.location = location
  if (description !== undefined) event.description = description
  if (status !== undefined) event.status = status.toUpperCase()
  if (recurrenceId !== undefined) event.recurrenceId = recurrenceId
  return event
}

function calendarsOf(jCal: unknown): ICAL.Component[] {
  if (Array.isArray(jCal) && jCal[0] === 'vcalendar') return [new ICAL.Component(jCal)]
  if (Array.isArray(jCal)) return jCal.filter((item) => Array.isArray(item) && item[0] === 'vcalendar').map((item) => new ICAL.Component(item))
  return []
}

/** Parses and expands one or more VCALENDARs; all-day events are skipped. */
export function parseIcs(icsText: string): IcsParseResult {
  const events: IcsEvent[] = []
  let skipped = 0

  for (const calendar of calendarsOf(ICAL.parse(icsText))) {
    for (const zone of calendar.getAllSubcomponents('vtimezone')) {
      if (zone.getFirstPropertyValue('tzid')) ICAL.TimezoneService.register(zone)
    }
    const parsed = calendar.getAllSubcomponents('vevent').map((component) => new ICAL.Event(component))
    const masters = parsed.filter((event) => !event.isRecurrenceException())
    const handledExceptions = new Set<ICAL.Component>()

    for (const master of masters) {
      if (master.startDate.isDate || master.endDate.isDate) {
        skipped++
        continue
      }
      const recurring = master.isRecurring()
      const limit = master.startDate.toJSDate().getTime() + TWO_YEARS_MS
      const seen = new Set<string>()
      const exDates = master.component
        .getAllProperties('exdate')
        .flatMap((property) => property.getValues())
        .map((value) => {
          if (!(value instanceof ICAL.Time)) return null
          if (!value.isDate) return toIso(value)
          return `${pad(value.year, 4)}-${pad(value.month)}-${pad(value.day)}`
        })
        .filter((value): value is string => value !== null)

      const addOccurrence = (occurrence: ICAL.Time): void => {
        const slot = toIso(occurrence)
        if (slot === null || seen.has(slot)) return
        seen.add(slot)
        const details = master.getOccurrenceDetails(occurrence)
        const item = details.item ?? master
        const start = toIso(details.startDate ?? item.startDate)
        const end = toIso(details.endDate ?? item.endDate)
        if (start === null || end === null) return

        const overridden = item !== master && item.isRecurrenceException()
        if (overridden) handledExceptions.add(item.component)
        const originalSlot = overridden ? (toIso(details.recurrenceId) ?? start) : undefined
        events.push(
          eventFrom(master.uid, item.component, start, end, recurring, start, originalSlot),
        )
      }

      // ical.js's expander skips DTSTART when only RDATEs are present; RFC 5545 always includes it.
      if (recurring) {
        const firstSlot = toIso(master.startDate)
        const firstInstant = firstSlot === null ? Number.NaN : Date.parse(firstSlot)
        // An EXDATE excludes the slot only when it names the same instant, not merely the same day.
        const excluded = exDates.some((date) => {
          const instant = Date.parse(date)
          return !Number.isNaN(instant) && !Number.isNaN(firstInstant) && instant === firstInstant
        })
        if (firstSlot && !excluded) addOccurrence(master.startDate)
      }

      const iterator = master.iterator()
      let generated = 0
      for (let occurrence = iterator.next(); occurrence && generated < MAX_OCCURRENCES; occurrence = iterator.next()) {
        generated++
        if (occurrence.toJSDate().getTime() > limit) break
        addOccurrence(occurrence)
      }
    }

    // An overridden instance without its master in the file is still a real occurrence.
    for (const event of parsed) {
      if (!event.isRecurrenceException() || handledExceptions.has(event.component)) continue
      if (event.startDate.isDate || event.endDate.isDate) {
        skipped++
        continue
      }
      const start = toIso(event.startDate)
      const end = toIso(event.endDate)
      const identity = toIso(event.recurrenceId) ?? start
      if (start === null || end === null || identity === null) continue
      events.push(eventFrom(event.uid, event.component, start, end, true, start, identity))
    }
  }

  Object.defineProperty(events, 'skipped', { value: skipped, enumerable: false })
  return events as IcsParseResult
}
