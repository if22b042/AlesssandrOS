/**
 * Owner: P8 (NFR-SEC-03). The HTTP server of the phone sync. One `http.Server` per private address of this PC
 * (LAN or Tailscale), never 0.0.0.0. Every request except `/v1/ping` and `/v1/pair` needs `Authorization: Bearer <token>`;
 * failed tokens and wrong codes are rate-limited per remote address (5 per minute).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import { PhoneApi } from './api'
import { DeviceRegistry, FailureLimiter, type DeviceInfo } from './devices'
import { assertBindable, bindableAddresses, isAllowedPeer, type Interfaces } from './net'
import { networkInterfaces } from 'node:os'

export const MAX_BODY_BYTES = 1024 * 1024
export const DEFAULT_PORT = 47831

export interface Listening {
  address: string
  port: number
}

export interface PhoneServerOptions {
  api: PhoneApi
  devices: DeviceRegistry
  /** 0 picks a free port (tests). */
  port?: number
  now?: () => number
  /** Tests only: also allow 127.0.0.1. */
  allowLoopback?: boolean
  interfaces?: () => Interfaces
  onPaired?: (device: DeviceInfo) => void
}

const pairSchema = z.strictObject({ code: z.string().regex(/^\d{6}$/), name: z.string().trim().max(60).optional() })
const CORS_ORIGINS = new Set(['http://localhost', 'https://localhost', 'capacitor://localhost'])

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0)
    if (declared > MAX_BODY_BYTES) {
      reject(new BodyTooLarge())
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new BodyTooLarge())
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export class PhoneServer {
  private readonly servers = new Map<string, Server>()
  private readonly limiter: FailureLimiter
  private readonly now: () => number
  private readonly port: number

  constructor(private readonly options: PhoneServerOptions) {
    this.now = options.now ?? Date.now
    this.limiter = new FailureLimiter(this.now)
    this.port = options.port ?? DEFAULT_PORT
  }

  listening(): Listening[] {
    return [...this.servers.entries()].map(([address, s]) => ({ address, port: (s.address() as AddressInfo).port }))
  }

  /** Binds one address. Anything that is not a private LAN or Tailscale IPv4 address is refused. */
  async listenOn(address: string): Promise<Listening> {
    assertBindable(address, this.options.allowLoopback === true)
    const existing = this.servers.get(address)
    if (existing) return { address, port: (existing.address() as AddressInfo).port }
    const server = createServer((req, res) => void this.onRequest(req, res))
    server.requestTimeout = 15_000
    server.headersTimeout = 10_000
    server.keepAliveTimeout = 5_000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: address, port: this.port }, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.on('error', () => undefined)
    this.servers.set(address, server)
    return { address, port: (server.address() as AddressInfo).port }
  }

  /** Makes the bound addresses match the PC's current private addresses (call again when the network changes). */
  async sync(): Promise<Listening[]> {
    const wanted = new Set(bindableAddresses((this.options.interfaces ?? networkInterfaces)(), this.options.allowLoopback === true))
    for (const [address, server] of this.servers) {
      if (wanted.has(address)) continue
      this.servers.delete(address)
      await closeServer(server)
    }
    for (const address of wanted) {
      try {
        await this.listenOn(address)
      } catch (e) {
        if (this.servers.size === 0 && wanted.size === 1) throw e // the only address failed (port taken)
      }
    }
    return this.listening()
  }

  async stop(): Promise<void> {
    const all = [...this.servers.values()]
    this.servers.clear()
    await Promise.all(all.map(closeServer))
  }

  private send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}, origin?: string): void {
    const text = JSON.stringify(body)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(origin && CORS_ORIGINS.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
      ...extra,
    })
    res.end(text)
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const reply = (status: number, body: unknown, extra: Record<string, string> = {}): void => this.send(res, status, body, extra, origin)
    try {
      const remote = req.socket.remoteAddress
      if (!isAllowedPeer(remote, this.options.allowLoopback === true)) {
        reply(403, { error: 'Not allowed' })
        return
      }
      const key = (remote ?? '').replace(/^::ffff:/i, '')
      const url = new URL(req.url ?? '/', 'http://phone.invalid')
      const method = req.method ?? 'GET'

      if (method === 'OPTIONS') {
        res.writeHead(204, {
          ...(origin && CORS_ORIGINS.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
        })
        res.end()
        return
      }
      if (url.pathname === '/v1/ping' && method === 'GET') {
        reply(200, { app: 'alessandros', version: 1 })
        return
      }

      const wait = this.limiter.retryAfter(key)
      if (wait > 0) {
        reply(429, { error: 'Too many attempts. Wait a moment.' }, { 'Retry-After': String(wait) })
        return
      }

      const isPair = url.pathname === '/v1/pair'
      if (!isPair) {
        // Authenticate before reading any body, so an unknown peer cannot make the PC buffer a megabyte.
        const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
        if (!this.options.devices.authenticate(token)) {
          this.limiter.record(key)
          reply(401, { error: 'Not signed in. Pair this phone again.' })
          return
        }
      }

      const raw = method === 'POST' ? await readBody(req) : Buffer.alloc(0)
      let body: unknown
      if (raw.length > 0) {
        try {
          body = JSON.parse(raw.toString('utf8'))
        } catch {
          reply(400, { error: 'Invalid request', fields: ['body: invalid_json'] })
          return
        }
      }

      if (isPair) {
        if (method !== 'POST') {
          reply(405, { error: 'Method not allowed' })
          return
        }
        const parsed = pairSchema.safeParse(body)
        if (!parsed.success) {
          this.limiter.record(key)
          reply(400, { error: 'Invalid request', fields: ['code: invalid'] })
          return
        }
        const paired = await this.options.devices.pair(parsed.data.code, parsed.data.name ?? 'Phone')
        if (!paired) {
          this.limiter.record(key)
          reply(401, { error: 'That code is wrong or has expired' })
          return
        }
        this.options.onPaired?.(paired.device)
        reply(200, { token: paired.token, deviceId: paired.device.id })
        return
      }

      const result = await this.options.api.handle({ method, path: url.pathname, query: url.searchParams, body })
      reply(result.status, result.body)
    } catch (e) {
      if (e instanceof BodyTooLarge) {
        reply(413, { error: 'Request too large' }, { Connection: 'close' })
        req.resume()
        return
      }
      reply(500, { error: 'Something went wrong on the PC' })
    }
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  })
}
