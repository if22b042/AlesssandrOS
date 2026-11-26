import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSecretStore, type SecretCrypto } from '../../../src/main/secrets'

/** Fake "encryption": reverse + marker, so plaintext never appears in the file. */
function fakeCrypto(available = true): SecretCrypto {
  return {
    isAvailable: () => available,
    encrypt: (s) => Buffer.from('enc:' + [...s].reverse().join(''), 'utf8'),
    decrypt: (b) => [...b.toString('utf8').slice(4)].reverse().join(''),
  }
}

describe('secret store', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'secrets-'))
    file = join(dir, 'nested', 'secrets.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('round-trips, checks, and deletes', () => {
    const store = createSecretStore({ filePath: file, crypto: fakeCrypto() })
    expect(store.has('a')).toBe(false)
    expect(store.get('a')).toBeNull()
    store.set('a', 'value-one')
    store.set('b', 'value-two')
    expect(store.get('a')).toBe('value-one')
    expect(store.has('b')).toBe(true)
    store.delete('a')
    expect(store.has('a')).toBe(false)
    expect(store.get('b')).toBe('value-two')
    // a second instance reads the same file
    expect(createSecretStore({ filePath: file, crypto: fakeCrypto() }).get('b')).toBe('value-two')
  })

  it('never writes plaintext to the file', () => {
    const store = createSecretStore({ filePath: file, crypto: fakeCrypto() })
    store.set('moodle.token', 'SUPERSECRET123')
    const raw = readFileSync(file, 'utf8')
    expect(raw).not.toContain('SUPERSECRET123')
    expect(raw).toContain('moodle.token')
  })

  it('refuses to store when encryption is unavailable, and writes nothing', () => {
    const store = createSecretStore({ filePath: file, crypto: fakeCrypto(false) })
    expect(() => store.set('x', 'SUPERSECRET123')).toThrow(/not available/)
    expect(store.has('x')).toBe(false)
    expect(() => readFileSync(file)).toThrow()
  })

  it('does not leak values in error messages', () => {
    const store = createSecretStore({ filePath: file, crypto: fakeCrypto(false) })
    try {
      store.set('x', 'SUPERSECRET123')
    } catch (e) {
      expect(String(e)).not.toContain('SUPERSECRET123')
    }
    const broken: SecretCrypto = {
      isAvailable: () => true,
      encrypt: (s) => Buffer.from(s),
      decrypt: (b) => {
        throw new Error(`bad ${b.toString()}`)
      },
    }
    const s2 = createSecretStore({ filePath: file, crypto: broken })
    s2.set('y', 'SUPERSECRET456')
    try {
      s2.get('y')
      expect.unreachable()
    } catch (e) {
      expect(String(e)).not.toContain('SUPERSECRET456')
      expect(String(e)).not.toContain(Buffer.from('SUPERSECRET456').toString('base64'))
    }
  })
})
