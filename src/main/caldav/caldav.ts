import { parseIcs, type IcsEvent } from '../calendar/ics'

/** FR-ORA-22: read-only CalDAV (PROPFIND discovery + REPORT calendar-query) against FHTW SOGo. */

export const SOGO_BASE_URL = 'https://sogo.technikum-wien.at/SOGo/dav/'

export interface CaldavCalendar {
  href: string
  name: string
}

export interface FetchCalendarOptions {
  baseUrl: string
  user: string
  password: string
  from: Date
  to: Date
  /** Injected so tests never touch the network. */
  fetch: typeof fetch
}

export interface FetchCalendarResult {
  events: IcsEvent[]
  calendars: CaldavCalendar[]
  /** Calendar objects that could not be parsed, plus all-day events the parser drops. */
  skipped: number
}

export class CaldavError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CaldavError'
  }
}

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>`

const utcStamp = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

export function buildReportBody(from: Date, to: Date): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
<d:prop><d:getetag/><c:calendar-data/></d:prop>
<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
<c:time-range start="${utcStamp(from)}" end="${utcStamp(to)}"/>
</c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`
}

// ---- minimal multistatus parsing (namespace-prefix tolerant) --------------------------------------

function decodeXml(text: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(text)
  if (cdata) return cdata[1] ?? ''
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
}

function elementText(block: string, name: string): string | undefined {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i').exec(block)
  return m ? decodeXml(m[1] ?? '').trim() : undefined
}

function responses(xml: string): string[] {
  return [...xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)].map((m) => m[1] ?? '')
}

export function parseCalendarCollections(xml: string, requestUrl: string): CaldavCalendar[] {
  const out: CaldavCalendar[] = []
  for (const block of responses(xml)) {
    const raw = /<(?:[\w-]+:)?resourcetype\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?resourcetype>/i.exec(block)?.[1] ?? ''
    if (!/<(?:[\w-]+:)?calendar(?:\s[^>]*)?\/?>/i.test(raw)) continue
    const href = elementText(block, 'href')
    if (!href) continue
    out.push({ href: new URL(href, requestUrl).toString(), name: elementText(block, 'displayname') || href })
  }
  return out
}

export function parseCalendarData(xml: string): string[] {
  return responses(xml)
    .map((block) => elementText(block, 'calendar-data'))
    .filter((data): data is string => data !== undefined && data.includes('BEGIN:VCALENDAR'))
}

// ---- requests --------------------------------------------------------------------------------------

function requireHttps(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new CaldavError('Calendar address is not a valid URL')
  }
  if (parsed.protocol !== 'https:') throw new CaldavError('Calendar address must use https; credentials are never sent over http')
  return parsed
}

async function dav(
  options: FetchCalendarOptions,
  method: 'PROPFIND' | 'REPORT',
  url: string,
  body: string,
): Promise<string> {
  requireHttps(url)
  const auth = Buffer.from(`${options.user}:${options.password}`, 'utf8').toString('base64')
  const response = await options.fetch(url, {
    method,
    // Never follow redirects: they could carry the credentials to another host or to http.
    redirect: 'manual',
    headers: { Authorization: `Basic ${auth}`, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body,
  })
  if (response.status === 401 || response.status === 403) throw new CaldavError('SOGo rejected the credentials')
  if (response.status !== 207) throw new CaldavError(`SOGo calendar request failed (HTTP ${response.status})`)
  return response.text()
}

/** PROPFIND the user's calendar home, then REPORT calendar-query on each calendar for the time range. */
export async function fetchCalendar(options: FetchCalendarOptions): Promise<FetchCalendarResult> {
  const base = requireHttps(options.baseUrl)
  const root = base.toString().endsWith('/') ? base.toString() : `${base.toString()}/`
  const homeUrl = `${root}${encodeURIComponent(options.user)}/Calendar/`
  const calendars = parseCalendarCollections(await dav(options, 'PROPFIND', homeUrl, PROPFIND_BODY), homeUrl).filter(
    (c) => new URL(c.href).origin === base.origin,
  )

  const events: IcsEvent[] = []
  const seen = new Set<string>()
  let skipped = 0
  const body = buildReportBody(options.from, options.to)
  for (const calendar of calendars) {
    for (const ics of parseCalendarData(await dav(options, 'REPORT', calendar.href, body))) {
      try {
        const parsed = parseIcs(ics)
        skipped += parsed.skipped
        for (const event of parsed) {
          if (seen.has(event.uid)) continue
          seen.add(event.uid)
          events.push(event)
        }
      } catch {
        skipped++
      }
    }
  }
  return { events, calendars, skipped }
}
