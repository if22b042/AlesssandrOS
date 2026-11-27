import { CHANNELS } from '../../shared/ipc/channels'
import { z } from 'zod'
import type { HistoryService } from '../history/HistoryService'
import { normalizeRel } from '../history/paths'
import type { HistoryStatus } from './types'
import { parsePayload, type Handle } from './util'

const previewSchema = z.strictObject({ scopePath: z.string().min(1).max(500), isoTime: z.string().min(10).max(40) })

const INTEGRITY_TTL_MS = 30 * 60 * 1000

export interface HistoryStatusDeps {
  handle: Handle
  /** Undefined when git is unavailable (history disabled). */
  history?: Omit<HistoryService, 'lastCommit'> & Partial<Pick<HistoryService, 'lastCommit'>>
  now?: () => Date
}

/** `history:status` and `history:restore-preview` (the other `history:*` channels are registered by `registerHistory`). */
export function registerHistoryStatus({ handle, history, now = () => new Date() }: HistoryStatusDeps): void {
  let integrity: HistoryStatus['integrity'] = null
  let checkedMs = 0

  handle(CHANNELS.history.restorePreview, (payload) => {
    if (!history) throw new Error('Version history is not available (git is missing).')
    const { scopePath, isoTime } = parsePayload(CHANNELS.history.restorePreview, previewSchema, payload)
    return history.restorePreview(normalizeRel(scopePath, { allowRoot: true }), isoTime)
  })

  handle(CHANNELS.history.status, async (): Promise<HistoryStatus> => {
    if (!history) return { available: false, lastCommit: null, lastBackup: null, integrity: null }
    const backups = await history.listBackups().catch(() => [])
    const lastBackup = backups.reduce<(typeof backups)[number] | null>((a, b) => (a === null || Date.parse(b.time) > Date.parse(a.time) ? b : a), null)
    if (integrity === null || now().getTime() - checkedMs > INTEGRITY_TTL_MS) {
      const report = await history.integrityCheck().catch((e: unknown) => ({ ok: false, problems: [e instanceof Error ? e.message.slice(0, 160) : 'check failed'] }))
      integrity = { ...report, checkedAt: now().toISOString() }
      checkedMs = now().getTime()
    }
    const lastCommit = (await history.lastCommit?.().catch(() => null)) ?? null
    return { available: true, lastCommit, lastBackup, integrity }
  })
}
