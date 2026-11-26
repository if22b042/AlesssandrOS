import { ulid } from 'ulid'
import type { Suggestion } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { viennaDate } from './mailStore'
import type { MailAccountId, MailAnalysis, RawMail } from './types'

/** BR-01: mail never changes the calendar; it only produces pending suggestions, each with a one-line reason. */

export type SuggestionOrigin = 'reservation' | 'timetable' | 'deadline'

export const suggestionKey = (account: string, messageId: string, origin: string): string => `${account}\u0000${messageId}\u0000${origin}`

export async function knownSuggestionKeys(store: DataStore): Promise<Set<string>> {
  const keys = new Set<string>()
  for (const file of await store.list('suggestion')) {
    const p = file.frontmatter.payload
    const source = p.source as { account?: unknown; messageId?: unknown } | undefined
    if (typeof source?.account === 'string' && typeof source.messageId === 'string' && typeof p.origin === 'string') {
      keys.add(suggestionKey(source.account, source.messageId, p.origin))
    }
  }
  return keys
}

type DraftSuggestion = Pick<Suggestion, 'kind' | 'reason' | 'payload'> & { origin: SuggestionOrigin }

/** Pure: the suggestions a classified mail should produce. */
export function suggestionsFor(account: MailAccountId, mail: Pick<RawMail, 'messageId' | 'fromName' | 'fromAddress' | 'date'>, analysis: MailAnalysis): DraftSuggestion[] {
  const source = { account, messageId: mail.messageId }
  const day = viennaDate(mail.date)
  const out: DraftSuggestion[] = []

  const r = analysis.reservation
  if (r) {
    const provider = r.provider ?? (mail.fromName || mail.fromAddress)
    const block = {
      title: r.title,
      start: r.start,
      ...(r.end ? { end: r.end } : {}),
      ...(r.location ? { location: r.location } : {}),
      kind: 'appointment',
    }
    out.push({
      origin: 'reservation',
      kind: r.cancels ? 'calendar-change' : 'new-block',
      reason: `${r.cancels ? 'Cancellation' : 'Reservation'} mail from ${provider}, ${day}`,
      payload: r.cancels ? { source, origin: 'reservation', cancels: true, match: block } : { source, origin: 'reservation', block },
    })
  }

  const t = analysis.timetableChange
  if (t) {
    out.push({
      origin: 'timetable',
      kind: 'calendar-change',
      reason: `Timetable change mail from ${mail.fromName || mail.fromAddress}, ${day}`,
      payload: { source, origin: 'timetable', change: t, ...(t.cancels ? { cancels: true } : {}) },
    })
  }

  const d = analysis.deadline
  if (d) {
    out.push({
      origin: 'deadline',
      kind: 'new-block',
      reason: `Deadline mentioned in mail from ${mail.fromName || mail.fromAddress}, ${day}`,
      payload: { source, origin: 'deadline', milestone: { title: d.title, date: d.date, ...(d.time ? { time: d.time } : {}) } },
    })
  }
  return out
}

/** Writes the suggestions not yet present (by account + messageId + origin); returns how many were created. */
export async function createSuggestions(
  store: DataStore,
  known: Set<string>,
  account: MailAccountId,
  mail: Pick<RawMail, 'messageId' | 'fromName' | 'fromAddress' | 'date'>,
  analysis: MailAnalysis,
  now: string,
  device: string,
): Promise<number> {
  let created = 0
  for (const draft of suggestionsFor(account, mail, analysis)) {
    const key = suggestionKey(account, mail.messageId, draft.origin)
    if (known.has(key)) continue
    known.add(key)
    const suggestion: Suggestion = {
      id: ulid(),
      type: 'suggestion',
      created: now,
      updated: now,
      device,
      kind: draft.kind,
      reason: draft.reason,
      payload: draft.payload,
      state: 'pending',
    }
    await store.write({ frontmatter: suggestion, body: '' })
    created++
  }
  return created
}
