/**
 * Owner: P8 (NFR-SEC-03). Pairing codes, device tokens and the failed-attempt limiter of the phone-sync server.
 * A token is shown to the phone once; the PC keeps only its SHA-256 hash and compares in constant time.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export const PAIRING_TTL_MS = 5 * 60_000
/** Wrong codes after which the shown code is burned (the user has to ask for a new one). */
export const MAX_WRONG_CODES = 5

export interface DeviceInfo {
  id: string
  name: string
  created: string
  lastSeen: string | null
}

export interface PairingState {
  code: string
  expiresAt: string
}

const storedSchema = z.array(
  z.object({
    id: z.string().min(1),
    name: z.string(),
    tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
    created: z.string(),
    lastSeen: z.string().nullable(),
  }),
)
type StoredDevice = z.infer<typeof storedSchema>[number]

export interface DeviceIo {
  read(): Promise<string | null>
  write(text: string): Promise<void>
}

/** At most `max` failures per `windowMs` per key (a remote address); a blocked key gets a retry delay. */
export class FailureLimiter {
  private readonly failures = new Map<string, number[]>()

  constructor(
    private readonly now: () => number,
    private readonly max = 5,
    private readonly windowMs = 60_000,
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs
    const list = (this.failures.get(key) ?? []).filter((t) => t > cutoff)
    if (list.length === 0) this.failures.delete(key)
    else this.failures.set(key, list)
    return list
  }

  /** Seconds until the key may try again, 0 when it is not blocked. */
  retryAfter(key: string): number {
    const list = this.recent(key)
    if (list.length < this.max) return 0
    const oldest = list[0] ?? this.now()
    return Math.max(1, Math.ceil((oldest + this.windowMs - this.now()) / 1000))
  }

  record(key: string): void {
    const list = this.recent(key)
    list.push(this.now())
    this.failures.set(key, list)
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function equalHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && timingSafeEqual(x, y)
}

function equalText(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

export class DeviceRegistry {
  private devices: StoredDevice[] = []
  private current: { code: string; expires: number; wrong: number } | null = null
  private lastSaved = 0

  constructor(
    private readonly io: DeviceIo,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    const text = await this.io.read()
    if (!text) return
    try {
      this.devices = storedSchema.parse(JSON.parse(text))
    } catch {
      this.devices = [] // a damaged file means no paired phone, never a crash
    }
  }

  private async save(): Promise<void> {
    await this.io.write(JSON.stringify(this.devices, null, 2))
    this.lastSaved = this.now()
  }

  list(): DeviceInfo[] {
    return this.devices.map(({ id, name, created, lastSeen }) => ({ id, name, created, lastSeen }))
  }

  /** A fresh 6-digit code valid for 5 minutes; it replaces the previous one. */
  newPairingCode(): PairingState {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    this.current = { code, expires: this.now() + PAIRING_TTL_MS, wrong: 0 }
    return { code, expiresAt: new Date(this.current.expires).toISOString() }
  }

  pairing(): PairingState | null {
    const c = this.current
    if (!c || c.expires <= this.now()) {
      this.current = null
      return null
    }
    return { code: c.code, expiresAt: new Date(c.expires).toISOString() }
  }

  clearPairing(): void {
    this.current = null
  }

  /**
   * Trades a valid code for a token. Null when there is no valid code or it is wrong; a wrong guess counts towards
   * burning the code. The code works once.
   */
  async pair(code: string, name: string): Promise<{ token: string; device: DeviceInfo } | null> {
    const c = this.current
    if (!c || c.expires <= this.now()) {
      this.current = null
      return null
    }
    if (!equalText(code, c.code)) {
      c.wrong += 1
      if (c.wrong >= MAX_WRONG_CODES) this.current = null
      return null
    }
    this.current = null
    const token = `aos1_${randomBytes(32).toString('base64url')}`
    const stamp = new Date(this.now()).toISOString()
    const device: StoredDevice = {
      id: randomBytes(8).toString('hex'),
      name: name.trim().slice(0, 60) || 'Phone',
      tokenHash: hashToken(token),
      created: stamp,
      lastSeen: stamp,
    }
    this.devices.push(device)
    await this.save()
    const { id, name: label, created, lastSeen } = device
    return { token, device: { id, name: label, created, lastSeen } }
  }

  /** The device a bearer token belongs to. Compares against every stored hash, with no early exit. */
  authenticate(token: string): DeviceInfo | null {
    if (token.length === 0 || token.length > 200) return null
    const hash = hashToken(token)
    let found: StoredDevice | null = null
    for (const d of this.devices) if (equalHex(hash, d.tokenHash)) found = d
    if (!found) return null
    found.lastSeen = new Date(this.now()).toISOString()
    // Persist the last-seen time at most once a minute; losing it on a crash is harmless.
    if (this.now() - this.lastSaved > 60_000) void this.save().catch(() => undefined)
    const { id, name, created, lastSeen } = found
    return { id, name, created, lastSeen }
  }

  async revoke(id: string): Promise<boolean> {
    const before = this.devices.length
    this.devices = this.devices.filter((d) => d.id !== id)
    if (this.devices.length === before) return false
    await this.save()
    return true
  }
}
