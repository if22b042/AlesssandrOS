import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'
import type { SecretCrypto } from '../../../src/main/secrets'
import { createSecretStore, type SecretStore } from '../../../src/main/secrets'
import type { Handle } from '../../../src/main/wiring/util'

export interface Harness {
  handle: Handle
  channels: () => string[]
  call(channel: string, payload?: unknown): Promise<unknown>
}

export function harness(): Harness {
  const handlers = new Map<string, (p: unknown) => unknown>()
  return {
    handle: ((channel: string, fn: (p: unknown) => unknown) => {
      handlers.set(channel, fn)
    }) as Handle,
    channels: () => [...handlers.keys()],
    async call(channel, payload) {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`no handler ${channel}`)
      return fn(payload)
    },
  }
}

export const fakeCrypto: SecretCrypto = {
  isAvailable: () => true,
  encrypt: (p) => Buffer.from(`enc:${p}`),
  decrypt: (c) => c.toString().slice(4),
}

export interface Tmp {
  dir: string
  store: FileDataStore
  secrets: SecretStore
  cleanup(): Promise<void>
}

export async function tmpEnv(): Promise<Tmp> {
  const dir = await mkdtemp(join(tmpdir(), 'aos-wiring-'))
  const store = await createDataStore({ root: join(dir, 'data'), device: 'test-pc', watch: false })
  const secrets = createSecretStore({ filePath: join(dir, 'user', 'secrets.json'), crypto: fakeCrypto })
  return { dir, store, secrets, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
