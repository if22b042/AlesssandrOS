import type { Importance, SyncStatus } from '../../main/wiring/types'
import type { MailDay, MailItem } from '../../shared/types'

export interface MailRow extends MailItem {
  /** Vienna day the mail belongs to (the `mail-day` file it lives in). */
  day: string
  /** The user's correction when there is one, else the model's judgement. */
  level: Importance
}

export interface DayGroup {
  day: string
  rows: MailRow[]
}

export const LOOK_AT_THIS_LIMIT = 12

export function effectiveImportance(item: Pick<MailItem, 'importance' | 'corrected'>): Importance {
  return item.corrected ?? item.importance
}

export function toRows(days: readonly MailDay[]): MailRow[] {
  return days.flatMap((d) => d.items.map((item) => ({ ...item, day: d.date, level: effectiveImportance(item) })))
}

/** Newest first. */
function byNewest(a: MailRow, b: MailRow): number {
  return b.date.localeCompare(a.date)
}

/** Important mail of the last `days` days (including today), newest first, capped. */
export function lookAtThis(rows: readonly MailRow[], today: string, days = 7): MailRow[] {
  const from = shiftDate(today, -(days - 1))
  return rows
    .filter((r) => r.level === 'important' && r.day >= from)
    .sort(byNewest)
    .slice(0, LOOK_AT_THIS_LIMIT)
}

/** All mail grouped by day, newest day first, newest mail first. */
export function groupByDay(rows: readonly MailRow[]): DayGroup[] {
  const map = new Map<string, MailRow[]>()
  for (const r of rows) map.set(r.day, [...(map.get(r.day) ?? []), r])
  return [...map.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, list]) => ({ day, rows: [...list].sort(byNewest) }))
}

export function shiftDate(date: string, delta: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

export function viennaToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export const SOGO_WEBMAIL_URL = 'https://sogo.technikum-wien.at/SOGo/'

export function webmailUrl(item: Pick<MailItem, 'account' | 'messageId'>): string {
  if (item.account === 'sogo') return SOGO_WEBMAIL_URL
  const id = item.messageId.replace(/^<|>$/g, '')
  return `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(id)}`
}

export function senderName(from: string): string {
  const named = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(from)
  return (named?.[1] ?? from).trim() || from
}

export function dayHeading(day: string, today: string): string {
  if (day === today) return 'Today'
  if (day === shiftDate(today, -1)) return 'Yesterday'
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00Z`))
}

export function timeText(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

export const ACCOUNT_NAMES: Record<MailItem['account'], string> = { gmail: 'Gmail', sogo: 'FHTW mail' }

/** Calm status line for one account or the whole sync. */
export function statusLine(status: Pick<SyncStatus<unknown>, 'configured' | 'syncing' | 'lastRun' | 'lastError'> | null): string {
  if (status === null) return 'Checking'
  if (!status.configured) return 'Not set up yet'
  if (status.syncing) return 'Syncing now'
  const when = status.lastRun === null ? 'Not synced yet' : `Last sync ${timeText(status.lastRun)}`
  return status.lastError === null ? when : `${when}. Could not reach the mailbox this time; it will try again.`
}

/** One mailbox's own line: its last sync and what it fetched, or a calm note when the last try failed. */
export function accountLine(acc: { lastSync: string | null; lastError: string | null; fetched: number } | undefined, syncing: boolean): string {
  if (syncing) return 'Syncing now'
  if (acc === undefined) return 'Not synced yet'
  const when = acc.lastSync === null ? 'Not synced yet' : `Last sync ${timeText(acc.lastSync)}, ${acc.fetched === 1 ? '1 new mail' : `${acc.fetched} new mails`}`
  return acc.lastError === null ? when : `${when}. The last try did not work: ${acc.lastError.replace(/^\w+: /, '')}`
}

/** One entry per line; blanks and duplicates (case-insensitive) dropped. */
export function parseRuleList(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of text.split(/[\r\n,]+/)) {
    const v = line.trim()
    if (v === '' || seen.has(v.toLowerCase())) continue
    seen.add(v.toLowerCase())
    out.push(v)
  }
  return out
}

export const IMPORTANCE_OPTIONS: readonly { value: Importance; label: string }[] = [
  { value: 'important', label: 'Important' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
]
