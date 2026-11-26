import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { importCisFile } from '../calendar'
import type { DataStore } from '../data/DataStore'
import { parsePayload, type Handle } from './util'

const schema = z.strictObject({ text: z.string().min(1).max(5_000_000) })

export interface CalendarDeps {
  handle: Handle
  store: DataStore
  now?: () => Date
}

/** FR-ORA CIS import: the renderer sends the text of an .ics file. Returns counts incl. conflicts. */
export function registerCalendar({ handle, store, now = () => new Date() }: CalendarDeps): void {
  handle(CHANNELS.calendar.importCis, async (payload) => {
    const { text } = parsePayload(CHANNELS.calendar.importCis, schema, payload)
    const c = await importCisFile(store, text, now().toISOString())
    return { created: c.created, updated: c.updated, cancelled: c.cancelled, conflicts: c.conflicts, skipped: c.skipped }
  })
}
