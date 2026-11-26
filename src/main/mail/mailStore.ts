import { ulid } from 'ulid'
import type { MailDay, MailItem } from '../../shared/types'
import type { DataStore } from '../data/DataStore'

/** FR-EMI-10: only summary, classification, sender, subject, date and message id are stored; never a body. */

const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Vienna calendar date (YYYY-MM-DD) of an instant. */
export function viennaDate(iso: string): string {
  return formatter.format(new Date(iso))
}

export const mailKey = (account: string, messageId: string): string => `${account}\u0000${messageId}`

/** Keys of every mail already stored, so a re-fetch neither re-summarises nor overwrites (corrections survive). */
export async function knownMailKeys(store: DataStore): Promise<Set<string>> {
  const keys = new Set<string>()
  for (const day of await store.list('mail-day')) {
    for (const item of day.frontmatter.items) keys.add(mailKey(item.account, item.messageId))
  }
  return keys
}

/** Appends items to their Vienna-day entity (one file per day), skipping ones already present. */
export async function storeMailItems(store: DataStore, items: readonly MailItem[], now: string, device: string): Promise<number> {
  const byDate = new Map<string, MailItem[]>()
  for (const item of items) {
    const date = viennaDate(item.date)
    byDate.set(date, [...(byDate.get(date) ?? []), item])
  }
  let stored = 0
  for (const [date, dayItems] of byDate) {
    const existing = (await store.list('mail-day', { where: { date } }))[0]
    const day: MailDay = existing
      ? { ...existing.frontmatter, items: [...existing.frontmatter.items], updated: now }
      : { id: ulid(), type: 'mail-day', created: now, updated: now, device, date, items: [], private: true }
    const have = new Set(day.items.map((i) => mailKey(i.account, i.messageId)))
    for (const item of dayItems) {
      if (have.has(mailKey(item.account, item.messageId))) continue
      have.add(mailKey(item.account, item.messageId))
      day.items.push(item)
      stored++
    }
    await store.write({ frontmatter: day, body: existing?.body ?? '' })
  }
  return stored
}
