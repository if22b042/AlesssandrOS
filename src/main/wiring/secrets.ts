import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import type { SecretCrypto, SecretStore } from '../secrets'
import type { HasSecretName, SecretName } from './types'
import { parsePayload, type Handle } from './util'

/** Only these names can be written from the renderer (BR-05). There is deliberately no read channel. */
export const SECRET_NAMES = ['moodle.password', 'mail.gmail.password', 'mail.sogo.password', 'sogo.password'] as const satisfies readonly SecretName[]
const HAS_NAMES = [...SECRET_NAMES, 'moodle.token'] as const satisfies readonly HasSecretName[]

const setSchema = z.strictObject({ name: z.enum(SECRET_NAMES), value: z.string().min(1).max(4096) })
const hasSchema = z.strictObject({ name: z.enum(HAS_NAMES) })

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

/** Electron `safeStorage` (DPAPI on Windows) behind the secret store's crypto seam. */
export function safeStorageCrypto(s: SafeStorageLike): SecretCrypto {
  return { isAvailable: () => s.isEncryptionAvailable(), encrypt: (p) => s.encryptString(p), decrypt: (c) => s.decryptString(c) }
}

export interface SecretsDeps {
  handle: Handle
  secrets: SecretStore
  /** Names consumed on arrival instead of stored (e.g. `moodle.password` signs in once and is discarded). */
  transient?: Partial<Record<SecretName, (value: string) => Promise<void>>>
}

export function registerSecrets({ handle, secrets, transient = {} }: SecretsDeps): void {
  handle(CHANNELS.secrets.set, async (payload) => {
    const { name, value } = parsePayload(CHANNELS.secrets.set, setSchema, payload)
    const sink = transient[name]
    if (sink) await sink(value)
    else secrets.set(name, value)
  })
  handle(CHANNELS.secrets.has, (payload) => secrets.has(parsePayload(CHANNELS.secrets.has, hasSchema, payload).name))
}
