import { CHANNELS } from '../../shared/ipc/channels'
import type { HistoryEntry, HistoryService } from '../history/HistoryService'
import type { HistoryStatus } from './types'
import type { Handle } from './util'

const INTEGRITY_TTL_MS = 30 * 60 * 1000

export interface HistoryStatusDeps {
  handle: Handle
  /** Undefined when git is unavailable (history disabled). */
  history?: HistoryService & { lastCommit?: () => Promise<HistoryEntry | null> }
  now?: () => Date
}

/** `history:status` (the other `history:*` channels are registered by `registerHistory`). */
export function registerHistoryStatus({ handle, history, now = () => new Date() }: HistoryStatusDeps): void {
  let integrity: HistoryStatus['integrity'] = null
  let checkedMs = 0

  handle(CHANNELS.history.status, async (): Promise<HistoryStatus> => {
    if (!history) return { available: false, lastCommit: null, lastBackup: null, integrity: null }
    const backups = await history.listBackups().catch(() => [])
    const lastBackup = backups.reduce<(typeof backups)[number] | null>((a, b) => (a === null || Date.parse(b.time) > Date.parse(a.time) ? b : a), null)
    if (integrity === null || now().getTime() - checkedMs > INTEGRITY_TTL_MS) {
      const report = await history.integrityCheck().catch((e: unknown) => ({ ok: false, problems: [e instanceof Error ? e.message.slice(0, 160) : 'check failed'] }))
      integrity = { ...report, checkedAt: now().toISOString() }
      checkedMs = now().getTime()
    }
    // HistoryService has no "last commit" query yet; used when the service offers one.
    const lastCommit = (await history.lastCommit?.().catch(() => null)) ?? null
    return { available: true, lastCommit, lastBackup, integrity }
  })
}
