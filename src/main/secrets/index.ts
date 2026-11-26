import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** BR-05 / NFR-SEC-02: secrets live only in the app's userData folder, encrypted for the current Windows user (DPAPI). */

export interface SecretCrypto {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

export interface SecretStore {
  set(name: string, value: string): void
  get(name: string): string | null
  delete(name: string): void
  has(name: string): boolean
}

export interface SecretStoreOptions {
  /** A file in userData, never in the data folder. */
  filePath: string
  crypto: SecretCrypto
}

/** Error messages never contain secret values. */
export class SecretStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecretStoreError'
  }
}

export function createSecretStore({ filePath, crypto }: SecretStoreOptions): SecretStore {
  function load(): Record<string, string> {
    if (!existsSync(filePath)) return {}
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape')
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') out[k] = v
      return out
    } catch {
      throw new SecretStoreError('Secret store file is unreadable')
    }
  }

  function save(entries: Record<string, string>): void {
    mkdirSync(dirname(filePath), { recursive: true })
    const tmp = `${filePath}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8')
    renameSync(tmp, filePath)
  }

  function requireCrypto(): void {
    if (!crypto.isAvailable()) throw new SecretStoreError('Secure storage is not available on this system')
  }

  return {
    set(name, value) {
      requireCrypto()
      const entries = load()
      entries[name] = crypto.encrypt(value).toString('base64')
      save(entries)
    },
    get(name) {
      const cipher = load()[name]
      if (cipher === undefined) return null
      requireCrypto()
      try {
        return crypto.decrypt(Buffer.from(cipher, 'base64'))
      } catch {
        throw new SecretStoreError('Could not decrypt a stored secret')
      }
    },
    delete(name) {
      const entries = load()
      if (!(name in entries)) return
      delete entries[name]
      save(entries)
    },
    has(name) {
      return name in load()
    },
  }
}
