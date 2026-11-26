import { CHANNELS } from '../../shared/ipc/channels'
import type { Settings } from '../../shared/types'
import { syncSogoCalendar } from '../caldav'
import type { DataStore } from '../data/DataStore'
import type { SecretStore } from '../secrets'
import { createJob, statusOf, type Job } from './scheduler'
import type { SogoStatus, SogoSyncSummary } from './types'
import type { Handle } from './util'

export const SOGO_INTERVAL_MS = 60 * 60 * 1000

export interface SogoDeps {
  handle: Handle
  store: DataStore
  secrets: SecretStore
  settings: () => Promise<Settings>
  fetch?: typeof fetch
  now?: () => Date
}

export function registerSogo(deps: SogoDeps): { job: Job<SogoSyncSummary> } {
  const { handle, store, secrets, now = () => new Date() } = deps

  const job = createJob<SogoSyncSummary>({
    intervalMs: SOGO_INTERVAL_MS,
    now,
    task: async () => {
      const user = (await deps.settings()).sogo?.user
      if (!user) return { skipped: true }
      const r = await syncSogoCalendar({ user, secrets, store, fetch: deps.fetch ?? fetch, now })
      return { result: { counts: r.counts ?? null, calendars: r.calendars }, ...(r.error !== undefined ? { error: r.error } : {}) }
    },
  })

  async function status(): Promise<SogoStatus> {
    return statusOf(job, (await deps.settings()).sogo?.user !== undefined)
  }

  handle(CHANNELS.sogo.status, () => status())
  handle(CHANNELS.sogo.syncNow, async () => {
    await job.runNow()
    return status()
  })
  return { job }
}
