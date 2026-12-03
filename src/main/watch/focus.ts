/** Owner: P9 (CAR, FOC-01). ntfy pushes at the start and end of every Orazio `study` block. Pure apart from `sendPush`. */
import { addDays, viennaWallClock } from '../../shared/command/vienna'
import { concreteBlocks } from '../../shared/rituals'
import type { Block } from '../../shared/types'
import { viennaDay } from '../wiring/util'

/** A push older than this (PC was asleep) is dropped, not sent late. */
export const STALE_MS = 5 * 60_000

export interface FocusPush {
  /** `<block id>|start` or `<block id>|end`; sent once. */
  key: string
  title: 'Focus'
  body: string
}

/** Pushes whose moment lies in (sinceMs, nowMs] and is at most 5 minutes old. */
export function duePushes(blocks: Block[], sinceMs: number, nowMs: number): FocusPush[] {
  const today = viennaDay(new Date(nowMs))
  const out: FocusPush[] = []
  const due = (at: number): boolean => at > sinceMs && at <= nowMs && nowMs - at <= STALE_MS
  const study = concreteBlocks(blocks, addDays(today, -1), today)
    .filter((b) => b.kind === 'study' && b.status !== 'cancelled' && b.allDay !== true)
    .sort((a, b) => a.start.localeCompare(b.start))
  for (const b of study) {
    const start = Date.parse(b.start)
    const end = Date.parse(b.end)
    if (due(start)) out.push({ key: `${b.id}|start`, title: 'Focus', body: `${b.title} starts · until ${viennaWallClock(end).time}` })
    if (due(end)) out.push({ key: `${b.id}|end`, title: 'Focus', body: `${b.title} done` })
  }
  return out
}

/** `<url>/<topic>`, or null when either is empty (pushes off) or the URL is not http(s). */
export function ntfyTarget(url: string, topic: string): string | null {
  const base = url.trim().replace(/\/+$/, '')
  const name = topic.trim().replace(/^\/+/, '')
  if (base === '' || name === '') return null
  try {
    const parsed = new URL(`${base}/${encodeURIComponent(name)}`)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

/** Never throws; false when ntfy did not take it. */
export async function sendPush(fetchFn: FetchLike, target: string, push: FocusPush): Promise<boolean> {
  try {
    const res = await fetchFn(target, { method: 'POST', body: push.body, headers: { Title: push.title }, signal: AbortSignal.timeout(10_000) })
    return res.ok
  } catch {
    return false
  }
}
