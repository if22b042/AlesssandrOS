import type { Importance, MailRules } from './types'

/**
 * FR-EMI-06: user rules applied after the model. An entry with "@" or a dotted-domain shape matches the sender
 * (address, or domain/subdomain); any other entry is a keyword matched in subject and summary.
 * alwaysImportant wins over neverImportant.
 */

const DOMAINISH = /^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/

function senderMatches(entry: string, address: string): boolean {
  const addr = address.toLowerCase()
  if (entry.includes('@') && !entry.startsWith('@')) return addr === entry
  const domain = entry.replace(/^@/, '')
  const at = addr.lastIndexOf('@')
  const host = at >= 0 ? addr.slice(at + 1) : ''
  return host === domain || host.endsWith(`.${domain}`)
}

function matches(entry: string, fromAddress: string, subject: string, summary: string): boolean {
  const e = entry.trim().toLowerCase()
  if (e === '') return false
  if (e.includes('@') || DOMAINISH.test(e)) return senderMatches(e, fromAddress)
  return `${subject}\n${summary}`.toLowerCase().includes(e)
}

export function applyRules(
  importance: Importance,
  rules: MailRules | undefined,
  mail: { fromAddress: string; subject: string; summary: string },
): { importance: Importance; why?: string } {
  if (!rules) return { importance }
  const hit = (list: string[]): string | undefined => list.find((e) => matches(e, mail.fromAddress, mail.subject, mail.summary))
  const always = hit(rules.alwaysImportant)
  if (always !== undefined) return { importance: 'important', why: `Matches your always-important rule "${always}"` }
  if (hit(rules.neverImportant) !== undefined) return { importance: 'low' }
  return { importance }
}
