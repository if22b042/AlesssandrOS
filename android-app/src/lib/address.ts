/**
 * The PC address typed on the phone. The app only ever sends the token to a private LAN IPv4 address, a Tailscale
 * IPv4 address (100.64/10) or a Tailscale name (*.ts.net): never to a public host.
 */
export const DEFAULT_PORT = 47831

function ipv4(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const parts = [m[1], m[2], m[3], m[4]]
  if (parts.some((p) => (p ?? '').length > 1 && (p ?? '').startsWith('0'))) return null
  const n = parts.map(Number)
  if (n.some((x) => x > 255)) return null
  return n as [number, number, number, number]
}

export function isPrivateHost(host: string): boolean {
  const ip = ipv4(host)
  if (ip) {
    const [a, b] = ip
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/i.test(host)
}

/** `192.168.1.20`, `192.168.1.20:47831` or `http://192.168.1.20:47831/` -> `http://192.168.1.20:47831`; otherwise null. */
export function normalizeAddress(input: string): string | null {
  const text = input.trim().replace(/^http:\/\//i, '').replace(/\/+$/, '')
  if (text === '' || /[/?#@\s]/.test(text)) return null
  const m = /^([^:]+)(?::(\d{1,5}))?$/.exec(text)
  if (!m?.[1]) return null
  const port = m[2] === undefined ? DEFAULT_PORT : Number(m[2])
  if (port < 1 || port > 65535) return null
  if (!isPrivateHost(m[1])) return null
  return `http://${m[1].toLowerCase()}:${port}`
}

export const isPairingCode = (text: string): boolean => /^\d{6}$/.test(text.trim())
