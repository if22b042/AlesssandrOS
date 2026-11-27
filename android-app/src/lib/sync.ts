/** One sync run (on app open and from the screen): send the queue, pull today and changes, set the alarm, upload usage. */
import { ApiError, type Change, type PcClient, type TodayResponse, type UsageEntry } from './api'
import type { OfflineQueue, FlushResult } from './queue'
import type { AppSettings } from './settings'
import { readJson, writeJson, type KeyValue } from './storage'

export interface AlarmPort {
  set(args: { time: string; label: string; mode: AppSettings['alarmMode'] }): Promise<void>
}
export interface UsagePort {
  hasAccess(): Promise<boolean>
  /** Per-package minutes of one calendar day on the phone (YYYY-MM-DD). */
  daily(date: string): Promise<UsageEntry[]>
}

export interface SyncDeps {
  client: PcClient
  queue: OfflineQueue
  kv: KeyValue
  settings: AppSettings
  alarm: AlarmPort
  usage: UsagePort
  now?: () => Date
}

export interface SyncResult {
  status: 'ok' | 'offline' | 'unauthorized' | 'rate-limited' | 'error'
  flushed: FlushResult | null
  today: TodayResponse | null
  alarmSet: string | null
  usageDays: number
  message: string
}

const TODAY_KEY = 'aos.today'
const CURSOR_KEY = 'aos.cursor'
const THOUGHTS_KEY = 'aos.thoughts'
const ALARM_KEY = 'aos.alarm'
const USAGE_KEY = 'aos.usage-final'
const KEEP_DAYS = 14
const MAX_PAGES = 20

export type ThoughtCache = Record<string, string[]>

export const cachedToday = (kv: KeyValue): TodayResponse | null => readJson<TodayResponse | null>(kv, TODAY_KEY, null)
export const cachedThoughts = (kv: KeyValue): ThoughtCache => readJson<ThoughtCache>(kv, THOUGHTS_KEY, {})

/** Applies changes from the PC; only thoughts are kept on the phone (by day, last two weeks). Upserts by day, so repeats are harmless. */
export function applyChanges(cache: ThoughtCache, changes: Change[]): ThoughtCache {
  const next = { ...cache }
  for (const c of changes) {
    if (c.type !== 'thought') continue
    const date = c.data['date']
    const list = c.data['thoughts']
    if (typeof date !== 'string' || !Array.isArray(list)) continue
    next[date] = list.filter((t): t is string => typeof t === 'string')
  }
  const keep = Object.keys(next).sort().slice(-KEEP_DAYS)
  return Object.fromEntries(keep.map((d) => [d, next[d] as string[]]))
}

const pad = (n: number): string => String(n).padStart(2, '0')
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function yesterday(d: Date): string {
  const y = new Date(d)
  y.setDate(y.getDate() - 1)
  return localDate(y)
}

export async function runSync(deps: SyncDeps): Promise<SyncResult> {
  const { client, queue, kv, settings, alarm, usage } = deps
  const now = (deps.now ?? ((): Date => new Date()))()
  const result: SyncResult = { status: 'ok', flushed: null, today: cachedToday(kv), alarmSet: null, usageDays: 0, message: 'Up to date' }

  try {
    result.flushed = await queue.flush(client)
    if (result.flushed.stopped !== null) {
      result.status = result.flushed.stopped
      result.message = stopMessage(result.flushed.stopped)
      return result
    }

    const today = await client.today()
    writeJson(kv, TODAY_KEY, today)
    result.today = today

    let cursor = kv.get(CURSOR_KEY)
    let thoughts = cachedThoughts(kv)
    for (let page = 0; page < MAX_PAGES; page++) {
      const batch = await client.changes(cursor)
      thoughts = applyChanges(thoughts, batch.changes)
      if (batch.cursor !== '') cursor = batch.cursor
      if (!batch.more) break
    }
    writeJson(kv, THOUGHTS_KEY, thoughts)
    if (cursor) kv.set(CURSOR_KEY, cursor)

    // FR-AND-01: only after the user switched it on, and only when the suggestion changed and is still ahead.
    if (settings.alarmFromPlan && today.alarm && Date.parse(today.alarm.time) > now.getTime() && kv.get(ALARM_KEY) !== `${settings.alarmMode}|${today.alarm.time}`) {
      await alarm.set({ time: today.alarm.time, label: today.alarm.firstBlockTitle, mode: settings.alarmMode })
      kv.set(ALARM_KEY, `${settings.alarmMode}|${today.alarm.time}`)
      result.alarmSet = today.alarm.time
    }

    // FR-AND-03 / FR-TIT-12: yesterday once more (so its last minutes count), then today.
    if (settings.usageUpload && (await usage.hasAccess())) {
      const dates = [localDate(now)]
      if (kv.get(USAGE_KEY) !== yesterday(now)) dates.unshift(yesterday(now))
      for (const date of dates) {
        const entries = await usage.daily(date)
        if (entries.length > 0) await client.usage({ date, device: settings.deviceName, entries })
        result.usageDays += 1
      }
      kv.set(USAGE_KEY, yesterday(now))
    }
    kv.set('aos.last-sync', now.toISOString())
    result.message = result.flushed.sent > 0 ? `Sent ${result.flushed.sent} waiting item${result.flushed.sent === 1 ? '' : 's'}` : 'Up to date'
    return result
  } catch (e) {
    if (e instanceof ApiError) {
      result.status = e.kind === 'offline' ? 'offline' : e.kind === 'unauthorized' ? 'unauthorized' : e.kind === 'rate-limited' ? 'rate-limited' : 'error'
      result.message = e.kind === 'offline' ? stopMessage('offline') : e.kind === 'unauthorized' ? stopMessage('unauthorized') : e.message
      return result
    }
    result.status = 'error'
    result.message = 'Sync failed'
    return result
  }
}

function stopMessage(kind: 'offline' | 'unauthorized' | 'rate-limited'): string {
  if (kind === 'offline') return 'The PC is not reachable. Your entries wait on this phone.'
  if (kind === 'unauthorized') return 'The PC does not know this phone. Pair it again.'
  return 'The PC asks to wait a minute.'
}
