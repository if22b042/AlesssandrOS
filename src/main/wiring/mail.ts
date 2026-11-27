import { join } from 'node:path'
import { ulid } from 'ulid'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { isoDateSchema, type Command, type Settings } from '../../shared/types'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import {
  createImapflowClient,
  DEFAULT_MAIL_ACCOUNTS,
  syncMail,
  type ImapFactory,
  type MailAccount,
  type MailAccountId,
  type MailRules,
  type MailState,
} from '../mail'
import type { SecretStore } from '../secrets'
import { createJob, statusOf, type Job } from './scheduler'
import type { MailAccountStatus, MailStatus, MailSyncSummary } from './types'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from './util'

export const MAIL_INTERVAL_MS = 30 * 60 * 1000

const correctSchema = z.strictObject({
  date: isoDateSchema,
  messageId: z.string().min(1).max(1000),
  importance: z.enum(['important', 'normal', 'low']),
})

export interface MailDeps {
  handle: Handle
  store: DataStore
  secrets: SecretStore
  ai: Pick<AiLayer, 'run'>
  settings: () => Promise<Settings>
  /** `<userData>`: the last-seen-UID state file lives here, not in the data folder. */
  userDataDir: string
  device: string
  imap?: ImapFactory
  now?: () => Date
}

/** Accounts configured in settings (user names only; passwords stay in the secret store). */
export function mailAccounts(settings: Settings): MailAccount[] {
  const out: MailAccount[] = []
  for (const id of ['gmail', 'sogo'] as const satisfies readonly MailAccountId[]) {
    const cfg = settings.mail?.[id]
    if (!cfg) continue
    const host = id === 'sogo' ? settings.mail?.sogo?.host : undefined
    out.push({
      ...DEFAULT_MAIL_ACCOUNTS[id],
      user: cfg.user,
      ...(cfg.address ? { address: cfg.address } : {}),
      ...(host ? { host } : {}),
    })
  }
  return out
}

/** Mail-to-self commands go to the command pipeline: stored as pending `command` entities (the command bar executes them). */
export async function queueCommands(store: DataStore, commands: readonly string[], now: Date, device: string): Promise<void> {
  const stamp = now.toISOString()
  for (const raw of commands) {
    const frontmatter: Command = { id: ulid(), type: 'command', created: stamp, updated: stamp, device, raw, result: 'pending' }
    await store.write({ frontmatter, body: '' })
  }
}

export function registerMail(deps: MailDeps): { job: Job<MailSyncSummary> } {
  const { handle, store, secrets, now = () => new Date() } = deps
  const statePath = join(deps.userDataDir, 'mail-state.json')

  const state = {
    async read(): Promise<MailState> {
      const raw = await readFileOrNull(statePath)
      try {
        const parsed = raw ? (JSON.parse(raw) as Partial<MailState>) : {}
        return { lastUid: parsed.lastUid ?? {} }
      } catch {
        return { lastUid: {} }
      }
    },
    write: (s: MailState): Promise<void> => writeFileAtomic(statePath, JSON.stringify(s)),
  }

  const perAccount: MailStatus['accounts'] = {}

  const job = createJob<MailSyncSummary>({
    intervalMs: MAIL_INTERVAL_MS,
    now,
    task: async () => {
      const settings = await deps.settings()
      const accounts = mailAccounts(settings)
      if (accounts.length === 0) return { skipped: true }
      const rules: MailRules = { alwaysImportant: settings.mail?.alwaysImportant ?? [], neverImportant: settings.mail?.neverImportant ?? [] }
      const r = await syncMail({
        accounts,
        secrets,
        imap: deps.imap ?? createImapflowClient,
        ai: deps.ai,
        store,
        now,
        state,
        rules,
        device: deps.device,
        onCommands: (commands) => queueCommands(store, commands, now(), deps.device),
      })
      const stamp = now().toISOString()
      for (const account of accounts) {
        const r1 = r.accounts[account.id]
        if (r1) perAccount[account.id] = { lastSync: r1.error === undefined ? stamp : (perAccount[account.id]?.lastSync ?? null), lastError: r1.error ?? null, fetched: r1.fetched }
      }
      for (const id of ['gmail', 'sogo'] as const) if (!accounts.some((a) => a.id === id)) delete perAccount[id]
      const result: MailSyncSummary = { fetched: r.fetched, stored: r.stored, suggestions: r.suggestions, commands: r.commands.length, errors: r.errors }
      return { result, ...(r.errors[0] !== undefined ? { error: r.errors[0] } : {}) }
    },
  })

  async function status(): Promise<MailStatus> {
    const accounts: Record<string, MailAccountStatus> = {}
    for (const a of mailAccounts(await deps.settings())) accounts[a.id] = perAccount[a.id] ?? { lastSync: null, lastError: null, fetched: 0 }
    return { ...statusOf(job, Object.keys(accounts).length > 0), accounts }
  }

  handle(CHANNELS.mail.status, () => status())
  handle(CHANNELS.mail.syncNow, async () => {
    await job.runNow()
    return status()
  })
  handle(CHANNELS.mail.correct, async (payload) => {
    const { date, messageId, importance } = parsePayload(CHANNELS.mail.correct, correctSchema, payload)
    const day = (await store.list('mail-day', { where: { date } }))[0]
    const item = day?.frontmatter.items.find((i) => i.messageId === messageId)
    if (!day || !item) throw new Error('mail:correct: no such mail')
    const items = day.frontmatter.items.map((i) => (i === item ? { ...i, corrected: importance } : i))
    await store.write({ frontmatter: { ...day.frontmatter, items, updated: now().toISOString() }, body: day.body })
  })
  return { job }
}
