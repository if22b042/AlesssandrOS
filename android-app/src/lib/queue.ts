/**
 * Offline queue (FR-AND-04): captures, thoughts and workouts typed while the PC is off wait on the phone and go out on the
 * next sync. Each item carries an id that the PC uses to ignore a repeat, so a lost answer never saves a line twice.
 */
import { ApiError, type CaptureResult, type PcClient, type WorkoutPayload } from './api'
import { newUlid } from './id'
import { readJson, writeJson, type KeyValue } from './storage'

export type QueueKind = 'capture' | 'thought' | 'workout'

export interface QueuedItem {
  id: string
  kind: QueueKind
  /** capture: the line; thought: the text; workout: the payload. */
  payload: string | WorkoutPayload
  /** Short text for the list on screen. */
  label: string
  created: string
}

/** A queued line the PC wants confirmed (like the second Enter of the command bar). */
export interface HeldCapture {
  id: string
  line: string
  summary: string
}

export interface FlushResult {
  sent: number
  held: number
  rejected: { label: string; message: string }[]
  remaining: number
  /** Why sending stopped early; the rest stays queued. */
  stopped: 'offline' | 'unauthorized' | 'rate-limited' | null
}

export const MAX_QUEUE = 200
const QUEUE_KEY = 'aos.queue'
const HELD_KEY = 'aos.held'

export class QueueFullError extends Error {
  constructor() {
    super('Too many unsent items. Connect to the PC first.')
  }
}

export class OfflineQueue {
  constructor(
    private readonly kv: KeyValue,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => newUlid(),
  ) {}

  list(): QueuedItem[] {
    return readJson<QueuedItem[]>(this.kv, QUEUE_KEY, [])
  }
  size(): number {
    return this.list().length
  }
  held(): HeldCapture[] {
    return readJson<HeldCapture[]>(this.kv, HELD_KEY, [])
  }

  private save(items: QueuedItem[]): void {
    writeJson(this.kv, QUEUE_KEY, items)
  }
  private saveHeld(items: HeldCapture[]): void {
    writeJson(this.kv, HELD_KEY, items)
  }

  add(kind: QueueKind, label: string, payload: string | WorkoutPayload): QueuedItem {
    const items = this.list()
    if (items.length >= MAX_QUEUE) throw new QueueFullError()
    const id = this.newId()
    const item: QueuedItem = { id, kind, label, payload: kind === 'workout' && typeof payload !== 'string' ? { ...payload, id: payload.id ?? id } : payload, created: this.now().toISOString() }
    this.save([...items, item])
    return item
  }

  discard(id: string): void {
    this.save(this.list().filter((i) => i.id !== id))
  }
  discardHeld(id: string): void {
    this.saveHeld(this.held().filter((h) => h.id !== id))
  }

  /** Sends a held line with the confirmation the user just gave. */
  async confirmHeld(id: string, client: PcClient): Promise<CaptureResult> {
    const held = this.held().find((h) => h.id === id)
    if (!held) return { ok: false, message: 'Nothing to confirm' }
    const result = await client.capture(held.line, { confirm: true, requestId: `${held.id}-c` })
    this.discardHeld(id)
    return result
  }

  private async send(item: QueuedItem, client: PcClient): Promise<CaptureResult> {
    switch (item.kind) {
      case 'capture':
        return client.capture(item.payload as string, { requestId: item.id })
      case 'thought':
        return client.thought(item.payload as string, item.id)
      case 'workout': {
        const r = await client.workout(item.payload as WorkoutPayload)
        return { ok: r.ok, message: r.duplicate ? 'Already saved' : 'Saved' }
      }
    }
  }

  /** Sends the queue in order. A PC that is off, a lost pairing or a rate limit stop the run; the rest stays queued. */
  async flush(client: PcClient): Promise<FlushResult> {
    const result: FlushResult = { sent: 0, held: 0, rejected: [], remaining: 0, stopped: null }
    const pending = this.list()
    const left: QueuedItem[] = []
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i] as QueuedItem
      if (result.stopped !== null) {
        left.push(item)
        continue
      }
      try {
        const outcome = await this.send(item, client)
        if (outcome.needsConfirmation && item.kind === 'capture') {
          this.saveHeld([...this.held(), { id: item.id, line: item.payload as string, summary: outcome.summary ?? item.label }])
          result.held += 1
        } else if (outcome.ok) result.sent += 1
        else result.rejected.push({ label: item.label, message: outcome.message })
      } catch (e) {
        if (e instanceof ApiError && e.kind === 'invalid') {
          result.rejected.push({ label: item.label, message: e.message })
        } else if (e instanceof ApiError && (e.kind === 'unauthorized' || e.kind === 'rate-limited')) {
          result.stopped = e.kind
          left.push(item)
        } else {
          result.stopped = 'offline'
          left.push(item)
        }
      }
    }
    this.save(left)
    result.remaining = left.length
    return result
  }
}

export type SubmitOutcome = { queued: false; result: CaptureResult } | { queued: true; item: QueuedItem }

/** Tries the PC now; when it cannot be reached the item waits in the queue. */
export async function submitOrQueue(
  queue: OfflineQueue,
  client: PcClient | null,
  kind: QueueKind,
  label: string,
  payload: string | WorkoutPayload,
  opts: { confirm?: boolean } = {},
): Promise<SubmitOutcome> {
  const item = queue.add(kind, label, payload)
  if (client === null) return { queued: true, item }
  try {
    const result = await (async (): Promise<CaptureResult> => {
      switch (kind) {
        case 'capture':
          return client.capture(payload as string, { ...(opts.confirm ? { confirm: true } : {}), requestId: item.id })
        case 'thought':
          return client.thought(payload as string, item.id)
        case 'workout': {
          const r = await client.workout(item.payload as WorkoutPayload)
          return { ok: r.ok, message: r.duplicate ? 'Already saved' : 'Workout saved' }
        }
      }
    })()
    // Answered (saved, refused, or waiting for the user's confirmation): it no longer belongs in the queue.
    queue.discard(item.id)
    return { queued: false, result }
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'invalid') {
      queue.discard(item.id)
      return { queued: false, result: { ok: false, message: e.message } }
    }
    return { queued: true, item }
  }
}
