/**
 * Owner: P8. Which addresses the phone-sync server may bind to or answer.
 * Allowed: private LAN IPv4 (10/8, 172.16/12, 192.168/16) and Tailscale (100.64/10). Never 0.0.0.0, never a public
 * address, never a host name, never IPv6. Loopback is allowed only when a test asks for it explicitly.
 */
import { networkInterfaces } from 'node:os'

export type AddressClass = 'lan' | 'tailscale' | 'loopback' | 'rejected'

export function parseIpv4(text: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (!match) return null
  const octets = [match[1], match[2], match[3], match[4]].map(Number)
  if (octets.some((n) => n > 255)) return null
  // Reject leading zeros ("010.0.0.1"): several parsers read them as octal.
  if ([match[1], match[2], match[3], match[4]].some((s) => (s ?? '').length > 1 && (s ?? '').startsWith('0'))) return null
  return octets as [number, number, number, number]
}

export function classifyAddress(text: string): AddressClass {
  const ip = parseIpv4(text)
  if (!ip) return 'rejected'
  const [a, b] = ip
  if (a === 10) return 'lan'
  if (a === 172 && b >= 16 && b <= 31) return 'lan'
  if (a === 192 && b === 168) return 'lan'
  if (a === 100 && b >= 64 && b <= 127) return 'tailscale'
  if (a === 127) return 'loopback'
  return 'rejected'
}

export function isBindable(address: string, allowLoopback = false): boolean {
  const kind = classifyAddress(address)
  return kind === 'lan' || kind === 'tailscale' || (allowLoopback && kind === 'loopback')
}

/** Throws unless the address may be bound. */
export function assertBindable(address: string, allowLoopback = false): void {
  if (!isBindable(address, allowLoopback)) throw new Error('The phone server only listens on private network addresses')
}

/** The peer address of a connection (`::ffff:192.168.1.5` is unwrapped) when it may talk to the server. */
export function isAllowedPeer(remote: string | undefined, allowLoopback = false): boolean {
  if (!remote) return false
  return isBindable(remote.replace(/^::ffff:/i, ''), allowLoopback)
}

export type Interfaces = ReturnType<typeof networkInterfaces>

/** Private IPv4 addresses of this PC, in a stable order. */
export function bindableAddresses(interfaces: Interfaces = networkInterfaces(), allowLoopback = false): string[] {
  const found = new Set<string>()
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      const family = info.family as string | number
      if (family !== 'IPv4' && family !== 4) continue
      if (info.internal && !allowLoopback) continue
      if (isBindable(info.address, allowLoopback)) found.add(info.address)
    }
  }
  return [...found].sort()
}
