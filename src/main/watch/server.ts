/**
 * Owner: P9 (CAR). HTTP server for the Garmin watch. Binds 127.0.0.1 only; the user exposes it to the tailnet with
 * `tailscale serve --bg --set-path /aos http://127.0.0.1:47840` (routes answer with and without the `/aos` prefix).
 * Auth: query parameter `k`, compared in constant time with the key in the secret store (BR-05).
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { HttpError } from '../sync/api'
import { MAX_WORKOUT_BYTES } from './workout'

export const WATCH_PORT = 47840
const HOST = '127.0.0.1'

export interface WatchApi {
  today(): Promise<unknown>
  gym(): Promise<unknown>
  workout(body: unknown): Promise<unknown>
}

export interface WatchServerOptions {
  /** 0 picks a free port (tests). */
  port: number
  key: () => string | null
  api: WatchApi
}

export function isLoopback(address: string | undefined): boolean {
  if (!address) return false
  if (address === '::1') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address.replace(/^::ffff:/i, ''))
}

/** Constant time: both sides are hashed to the same length first. An unset or empty key never matches. */
export function keyMatches(given: string, key: string | null): boolean {
  if (!key || !given) return false
  const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest()
  return timingSafeEqual(digest(given), digest(key))
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length'] ?? 0) > MAX_WORKOUT_BYTES) {
      reject(new TooLarge())
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_WORKOUT_BYTES) reject(new TooLarge())
      else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

const ROUTES: Record<string, string> = { '/watch/today': 'GET', '/watch/gym': 'GET', '/watch/workout': 'POST' }

export class WatchServer {
  private server: Server | null = null

  constructor(private readonly options: WatchServerOptions) {}

  async start(): Promise<void> {
    if (this.server) return
    const server = createServer((req, res) => void this.onRequest(req, res))
    server.requestTimeout = 15_000
    server.headersTimeout = 10_000
    server.keepAliveTimeout = 5_000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: HOST, port: this.options.port }, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.on('error', () => undefined)
    this.server = server
  }

  port(): number | null {
    return this.server ? (this.server.address() as AddressInfo).port : null
  }

  address(): string | null {
    return this.server ? (this.server.address() as AddressInfo).address : null
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  private send(res: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(text)
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!isLoopback(req.socket.remoteAddress)) {
        this.send(res, 403, { error: 'forbidden' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://watch.invalid')
      const path = url.pathname.replace(/^\/aos(?=\/)/, '')
      const method = req.method ?? 'GET'
      const wanted = ROUTES[path]
      if (!wanted) {
        this.send(res, 404, { error: 'not found' })
        return
      }
      // Read the body before any reply, so a refused request does not reset the connection (bounded to 64 KB).
      const raw = method === 'POST' ? await readBody(req) : null
      if (!keyMatches(url.searchParams.get('k') ?? '', this.options.key())) {
        this.send(res, 403, { error: 'forbidden' })
        return
      }
      if (method !== wanted) {
        this.send(res, 405, { error: 'method not allowed' })
        return
      }
      if (path === '/watch/today') this.send(res, 200, await this.options.api.today())
      else if (path === '/watch/gym') this.send(res, 200, await this.options.api.gym())
      else {
        let body: unknown
        try {
          body = JSON.parse((raw ?? Buffer.alloc(0)).toString('utf8'))
        } catch {
          this.send(res, 400, { error: 'bad json' })
          return
        }
        this.send(res, 200, await this.options.api.workout(body))
      }
    } catch (e) {
      if (e instanceof TooLarge) {
        res.setHeader('Connection', 'close')
        const given = new URL(req.url ?? '/', 'http://watch.invalid').searchParams.get('k') ?? ''
        if (keyMatches(given, this.options.key())) this.send(res, 413, { error: 'too large' })
        else this.send(res, 403, { error: 'forbidden' })
        req.resume()
        return
      }
      if (e instanceof HttpError) {
        this.send(res, e.status, { error: e.message, ...(e.extra ?? {}) })
        return
      }
      console.error('[watch] request failed:', e instanceof Error ? e.message : 'unknown')
      this.send(res, 500, { error: 'server error' })
    }
  }
}
