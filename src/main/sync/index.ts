/** Owner: P8. Phone sync: settings switch, pairing, device list (`phone:*` channels) and the lifetime of the server. */
import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../wiring/util'
import { PhoneApi } from './api'
import { createPhoneCapture } from './capture'
import { DeviceRegistry } from './devices'
import { DEFAULT_PORT, PhoneServer } from './server'
import type { PhoneStatus } from './types'

export type * from './types'
export { PhoneApi, alarmFor } from './api'
export { DeviceRegistry, FailureLimiter } from './devices'
export { PhoneServer } from './server'
export { classifyAddress, isBindable } from './net'

const CONFIG_FILE = 'phone-sync.json'
const DEVICES_FILE = 'phone-devices.json'
/** Re-checks the PC's addresses (Wi-Fi changes, Tailscale comes up) while the sync is on. */
const REBIND_MS = 60_000

const enabledSchema = z.strictObject({ enabled: z.boolean() })
const revokeSchema = z.strictObject({ id: z.string().min(1).max(40) })

export interface PhoneSyncDeps {
  handle: Handle
  store: DataStore
  dataRoot: string
  device: string
  ai: Pick<AiLayer, 'run'>
  /** Electron `userData`: the switch and the hashed tokens live here, outside the synced data folder. */
  userDataDir: string
  now?: () => Date
  port?: number
}

export interface PhoneSyncHandle {
  stop(): Promise<void>
}

async function readEnabled(path: string): Promise<boolean> {
  try {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(JSON.parse((await readFileOrNull(path)) ?? '{}'))
    return parsed.success && parsed.data.enabled
  } catch {
    return false
  }
}

export async function registerPhoneSync(deps: PhoneSyncDeps): Promise<PhoneSyncHandle> {
  const { handle, userDataDir } = deps
  const now = deps.now ?? ((): Date => new Date())
  const configPath = join(userDataDir, CONFIG_FILE)
  const devicePath = join(userDataDir, DEVICES_FILE)

  const devices = new DeviceRegistry({ read: () => readFileOrNull(devicePath), write: (t) => writeFileAtomic(devicePath, t) }, () => now().getTime())
  await devices.load()
  const api = new PhoneApi({
    store: deps.store,
    dataRoot: deps.dataRoot,
    now,
    capture: createPhoneCapture({ store: deps.store, dataRoot: deps.dataRoot, device: deps.device, ai: deps.ai, now }),
  })
  const server = new PhoneServer({ api, devices, port: deps.port ?? DEFAULT_PORT, now: () => now().getTime() })

  let enabled = await readEnabled(configPath)
  let error: string | null = null
  let timer: ReturnType<typeof setInterval> | undefined

  async function bind(): Promise<void> {
    try {
      await server.sync()
      error = server.listening().length === 0 ? 'No private network address found. Connect to your home Wi-Fi or Tailscale.' : null
    } catch {
      error = 'The phone port is already in use on this PC.'
    }
  }

  async function apply(): Promise<void> {
    if (timer) clearInterval(timer)
    timer = undefined
    if (!enabled) {
      await server.stop()
      devices.clearPairing()
      error = null
      return
    }
    await bind()
    timer = setInterval(() => void bind(), REBIND_MS)
    timer.unref()
  }

  function status(): PhoneStatus {
    return {
      enabled,
      urls: enabled ? server.listening().map((l) => `http://${l.address}:${l.port}`) : [],
      pairing: enabled ? devices.pairing() : null,
      devices: devices.list(),
      error,
    }
  }

  handle(CHANNELS.phone.status, () => status())
  handle(CHANNELS.phone.setEnabled, async (p) => {
    enabled = parsePayload(CHANNELS.phone.setEnabled, enabledSchema, p).enabled
    await writeFileAtomic(configPath, JSON.stringify({ enabled }))
    await apply()
    return status()
  })
  handle(CHANNELS.phone.newCode, () => {
    if (enabled) devices.newPairingCode()
    return status()
  })
  handle(CHANNELS.phone.revoke, async (p) => {
    await devices.revoke(parsePayload(CHANNELS.phone.revoke, revokeSchema, p).id)
    return status()
  })

  if (enabled) await apply()
  return {
    async stop() {
      if (timer) clearInterval(timer)
      await server.stop()
    },
  }
}
