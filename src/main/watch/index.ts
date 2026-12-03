/**
 * Owner: P9 (CAR). Garmin watch API: the localhost server (`/watch/today`, `/watch/gym`, `POST /watch/workout`),
 * its access key (secret store, shown once) and the ntfy focus pushes for study blocks (FOC-01).
 */
import { randomBytes } from 'node:crypto'
import { CHANNELS } from '../../shared/ipc/channels'
import type { Settings } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import type { SecretStore } from '../secrets'
import { loadSettings } from '../shell/settings'
import type { Handle } from '../wiring/util'
import { duePushes, ntfyTarget, sendPush, type FetchLike } from './focus'
import { buildGym, knownExercises } from './gym'
import { WATCH_PORT, WatchServer } from './server'
import { buildToday } from './today'
import type { WatchStatus } from './types'
import { parseWatchWorkout, toWorkout } from './workout'

export type * from './types'
export { WATCH_PORT } from './server'

const KEY_NAME = 'watch.key'
const TICK_MS = 30_000

export interface WatchDeps {
  handle: Handle
  store: DataStore
  secrets: SecretStore
  port?: number
  now?: () => Date
  fetch?: FetchLike
  /** 0 = no timer (tests call `tick`). */
  tickMs?: number
}

export interface WatchHandle {
  /** One focus-push check (the timer calls it every 30 s). */
  tick(): Promise<void>
  stop(): Promise<void>
}

const watchSettings = (s: Settings): NonNullable<Settings['watch']> => s.watch ?? { ntfyUrl: '', ntfyTopic: '', bodyParts: {} }

export async function registerWatch(deps: WatchDeps): Promise<WatchHandle> {
  const { handle, store, secrets } = deps
  const now = deps.now ?? ((): Date => new Date())
  const fetchFn: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init))

  let key: string | null = null
  try {
    key = secrets.get(KEY_NAME)
  } catch {
    console.error('[watch] the stored key could not be read; make a new one in Settings')
  }

  // Uploads run one at a time, so a retry racing its original cannot store the workout twice.
  let uploads: Promise<unknown> = Promise.resolve()
  const server = new WatchServer({
    port: deps.port ?? WATCH_PORT,
    key: () => key,
    api: {
      today: async () =>
        buildToday(
          (await store.list('block')).map((f) => f.frontmatter),
          (await store.list('milestone')).map((f) => f.frontmatter as unknown as Record<string, unknown>),
          now(),
        ),
      gym: async () => buildGym((await store.list('workout')).map((f) => f.frontmatter), watchSettings(await loadSettings(store)).bodyParts, now()),
      workout: (body) => {
        const input = parseWatchWorkout(body)
        const run = uploads.then(async () => {
          const workouts = (await store.list('workout')).map((f) => f.frontmatter)
          const workout = toWorkout(input, knownExercises(workouts, watchSettings(await loadSettings(store)).bodyParts), now())
          if (!(await store.read('workout', workout.id))) await store.write({ frontmatter: workout, body: '' })
          return { ok: true }
        })
        uploads = run.catch(() => undefined)
        return run
      },
    },
  })

  let error: string | null = null
  try {
    await server.start()
  } catch {
    error = `Port ${deps.port ?? WATCH_PORT} is already in use on this PC.`
    console.error('[watch] not started:', error)
  }

  const status = (): WatchStatus => {
    const port = server.port()
    return { hasKey: key !== null, url: port === null ? null : `http://127.0.0.1:${port}`, error }
  }

  handle(CHANNELS.watch.status, () => status())
  handle(CHANNELS.watch.newKey, () => {
    const fresh = randomBytes(24).toString('base64url')
    secrets.set(KEY_NAME, fresh)
    key = fresh
    return { key: fresh, status: status() }
  })

  let since = now().getTime()
  let sent = new Set<string>()
  let sentDay = ''
  async function tick(): Promise<void> {
    const at = now().getTime()
    const from = since
    since = at
    const day = new Date(at).toISOString().slice(0, 10)
    if (day !== sentDay) {
      sent = new Set()
      sentDay = day
    }
    try {
      const settings = watchSettings(await loadSettings(store))
      const target = ntfyTarget(settings.ntfyUrl, settings.ntfyTopic)
      if (target === null) return
      const due = duePushes((await store.list('block')).map((f) => f.frontmatter), from, at).filter((p) => !sent.has(p.key))
      for (const push of due) {
        sent.add(push.key)
        if (!(await sendPush(fetchFn, target, push))) console.error('[watch] focus push not delivered')
      }
    } catch (e) {
      console.error('[watch] focus check failed:', e instanceof Error ? e.message : 'unknown')
    }
  }

  const tickMs = deps.tickMs ?? TICK_MS
  const timer = tickMs > 0 ? setInterval(() => void tick(), tickMs) : undefined
  timer?.unref()

  return {
    tick,
    async stop() {
      if (timer) clearInterval(timer)
      await server.stop()
    },
  }
}
