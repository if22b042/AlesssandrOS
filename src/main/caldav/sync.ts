import type { DataStore } from '../data/DataStore'
import type { ImportCounts } from '../calendar/cisImport'
import type { SecretStore } from '../secrets'
import { fetchCalendar, SOGO_BASE_URL } from './caldav'
import { applySogoImport, planSogoImport, type SogoBlock } from './plan'

export interface SyncSogoOptions {
  user: string
  secrets: Pick<SecretStore, 'get'>
  store: DataStore
  fetch: typeof fetch
  now: () => Date
  baseUrl?: string
  /** Days before / after now to read (defaults 7 / 120). */
  pastDays?: number
  futureDays?: number
}

export interface SyncSogoResult {
  counts?: ImportCounts
  calendars: number
  error?: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** FR-ORA-22 / IR-02: `sogo.password`, falling back to the SOGo mail password. Errors are calm and secret-free. */
export async function syncSogoCalendar(options: SyncSogoOptions): Promise<SyncSogoResult> {
  const password = options.secrets.get('sogo.password') ?? options.secrets.get('mail.sogo.password')
  if (password === null || password === '') return { calendars: 0, error: 'SOGo: no password stored yet' }
  const now = options.now()
  const from = new Date(now.getTime() - (options.pastDays ?? 7) * DAY_MS)
  const to = new Date(now.getTime() + (options.futureDays ?? 120) * DAY_MS)
  try {
    const fetched = await fetchCalendar({
      baseUrl: options.baseUrl ?? SOGO_BASE_URL,
      user: options.user,
      password,
      from,
      to,
      fetch: options.fetch,
    })
    const existing = (await options.store.list('block', { where: { source: 'sogo' } })).map((f) => f.frontmatter as SogoBlock)
    const plan = planSogoImport(fetched.events, existing, now, { from, to })
    plan.skipped += fetched.skipped
    return { counts: await applySogoImport(options.store, plan), calendars: fetched.calendars.length }
  } catch (error) {
    const reason = error instanceof Error ? error.message.split(password).join('***') : 'unknown error'
    return { calendars: 0, error: `SOGo: calendar sync failed (${reason.slice(0, 120)})` }
  }
}
