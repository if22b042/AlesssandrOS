import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import type { SecretStore } from '../secrets'
import type { MailItem } from '../../shared/types'
import { fetchNew } from './imap'
import { knownMailKeys, mailKey, storeMailItems } from './mailStore'
import { buildMailPrompt, parseMailAnalysis } from './prompt'
import { applyRules } from './rules'
import { createSuggestions, knownSuggestionKeys } from './suggestions'
import { mailPasswordKey, type ImapFactory, type MailAccount, type MailAccountId, type MailRules, type RawMail } from './types'

/** Last seen UID per account, kept in a small state file in userData (read/write injected). */
export interface MailState {
  lastUid: Partial<Record<MailAccountId, number>>
}
export interface MailStateStore {
  read(): Promise<MailState>
  write(state: MailState): Promise<void>
}

export interface SyncMailOptions {
  accounts: readonly MailAccount[]
  secrets: Pick<SecretStore, 'get'>
  imap: ImapFactory
  ai: Pick<AiLayer, 'run'>
  store: DataStore
  now: () => Date
  state: MailStateStore
  rules?: MailRules
  device?: string
  maxMessages?: number
  /**
   * Receives the mail-to-self commands of one account before its mail is stored and its UID advanced.
   * If it rejects, that account is reported as failed and re-fetched next run (nothing is lost).
   */
  onCommands?: (commands: string[]) => Promise<void>
}

export interface SyncMailResult {
  fetched: number
  stored: number
  suggestions: number
  /** FR-AL-44: `[AOS]` mail-to-self commands for the command bar pipeline; never executed here. */
  commands: string[]
  errors: string[]
  /** Outcome per configured account of this run: how many mails were fetched, and why it failed if it did. */
  accounts: Partial<Record<MailAccountId, { fetched: number; error?: string }>>
}

const AOS_TAG = /\[AOS\]/i

/** A mail from the account's own address with `[AOS]` in the subject → the command text, else undefined. */
export function mailToSelfCommand(account: MailAccount, mail: Pick<RawMail, 'fromAddress' | 'subject' | 'text'>): string | undefined {
  const own = (account.address ?? (account.user.includes('@') ? account.user : '')).toLowerCase()
  if (own === '' || mail.fromAddress.toLowerCase() !== own || !AOS_TAG.test(mail.subject)) return undefined
  const fromSubject = mail.subject.replace(/\[AOS\]/gi, '').replace(/\s+/g, ' ').trim()
  if (fromSubject !== '') return fromSubject
  const firstLine = mail.text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '')
  return firstLine
}

function calmError(account: MailAccount, error: unknown, password: string): string {
  let reason = error instanceof Error ? error.message : 'unknown error'
  if (password !== '') reason = reason.split(password).join('***')
  return `${account.id}: could not fetch mail (${reason.slice(0, 120)})`
}

const iso = (d: Date): string => d.toISOString()

export async function syncMail(options: SyncMailOptions): Promise<SyncMailResult> {
  const { secrets, ai, store, state } = options
  const device = options.device ?? 'main-pc'
  const result: SyncMailResult = { fetched: 0, stored: 0, suggestions: 0, commands: [], errors: [], accounts: {} }
  const current = await state.read()
  const lastUid: MailState['lastUid'] = { ...current.lastUid }
  const known = await knownMailKeys(store)
  const knownSuggestions = await knownSuggestionKeys(store)

  for (const account of options.accounts) {
    const password = secrets.get(mailPasswordKey(account.id))
    if (password === null || password === '') {
      const message = `${account.id}: no password stored yet`
      result.errors.push(message)
      result.accounts[account.id] = { fetched: 0, error: message }
      continue
    }
    try {
      const sinceUid = lastUid[account.id] ?? 0
      const mails = await fetchNew(account, sinceUid, {
        password,
        imap: options.imap,
        ...(options.maxMessages !== undefined ? { maxMessages: options.maxMessages } : {}),
      })
      result.fetched += mails.length
      result.accounts[account.id] = { fetched: mails.length }
      const items: MailItem[] = []
      const accountCommands: string[] = []
      let maxUid = sinceUid
      for (const mail of mails) {
        maxUid = Math.max(maxUid, mail.uid)
        if (known.has(mailKey(account.id, mail.messageId))) continue
        known.add(mailKey(account.id, mail.messageId))
        const now = iso(options.now())

        const command = mailToSelfCommand(account, mail)
        if (command !== undefined) {
          accountCommands.push(command)
          items.push({ account: account.id, messageId: mail.messageId, from: mail.fromAddress, subject: mail.subject, date: mail.date, summary: 'Command to self', importance: 'low', kind: 'command' })
          continue
        }

        const ran = await ai
          .run({ task: 'mail-classification', input: [{ source: 'mail-summary', text: buildMailPrompt(mail) }] })
          .catch(() => undefined)
        const analysis = parseMailAnalysis(ran?.ok === true ? ran.output : undefined, mail.subject)
        const ruled = applyRules(analysis.importance, options.rules, { fromAddress: mail.fromAddress, subject: mail.subject, summary: analysis.summary })
        const why = ruled.why ?? analysis.why
        const item: MailItem = {
          account: account.id,
          messageId: mail.messageId,
          from: mail.fromName ? `${mail.fromName} <${mail.fromAddress}>` : mail.fromAddress,
          subject: mail.subject,
          date: mail.date,
          summary: analysis.summary,
          importance: ruled.importance,
          kind: analysis.kind,
        }
        if (why !== undefined && ruled.importance === 'important') item.why = why
        items.push(item)
        result.suggestions += await createSuggestions(store, knownSuggestions, account.id, mail, analysis, now, device)
      }
      if (accountCommands.length > 0) await options.onCommands?.([...accountCommands])
      result.commands.push(...accountCommands)
      result.stored += await storeMailItems(store, items, iso(options.now()), device)
      if (maxUid > sinceUid) {
        lastUid[account.id] = maxUid
        await state.write({ lastUid: { ...lastUid } })
      }
    } catch (error) {
      const message = calmError(account, error, password)
      result.errors.push(message)
      result.accounts[account.id] = { fetched: result.accounts[account.id]?.fetched ?? 0, error: message }
    }
  }
  return result
}
