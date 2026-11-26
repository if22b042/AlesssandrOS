import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { SecretStore } from '../secrets'

export const MOODLE_TOKEN_SECRET = 'moodle.token'

export class MoodleError extends Error {
  readonly errorcode: string
  constructor(errorcode: string, message: string) {
    super(message)
    this.name = 'MoodleError'
    this.errorcode = errorcode
  }
}

/** Token missing/invalid/expired or bad login: the UI asks the user to sign in again. */
export class MoodleAuthError extends MoodleError {
  constructor(errorcode: string, message: string) {
    super(errorcode, message)
    this.name = 'MoodleAuthError'
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
export type ParamValue = string | number | boolean | ParamValue[] | { [k: string]: ParamValue }

function stripSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/** Moodle array syntax: courseids[0]=1, a[0][b]=x. */
export function encodeParams(params: Record<string, ParamValue>): URLSearchParams {
  const out = new URLSearchParams()
  const walk = (key: string, value: ParamValue): void => {
    if (Array.isArray(value)) value.forEach((v, i) => walk(`${key}[${i}]`, v))
    else if (typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(`${key}[${k}]`, v)
    else out.append(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
  }
  for (const [k, v] of Object.entries(params)) walk(k, v)
  return out
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    throw new MoodleError('badresponse', 'Moodle returned an unreadable response')
  }
}

/** Credentials go only in the POST body. The password is not kept; the caller stores the returned token. */
export async function login(baseUrl: string, username: string, password: string, fetchImpl: FetchLike = fetch): Promise<string> {
  const res = await fetchImpl(`${stripSlash(baseUrl)}/login/token.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password, service: 'moodle_mobile_app' }).toString(),
  })
  if (!res.ok) throw new MoodleError('http', `Moodle login failed (HTTP ${res.status})`)
  const body = await readJson(res)
  if (isRecord(body) && typeof body['token'] === 'string' && body['token'] !== '') return body['token']
  const code = isRecord(body) && typeof body['errorcode'] === 'string' ? body['errorcode'] : 'invalidlogin'
  throw new MoodleAuthError(code, 'Moodle sign-in failed: check username and password')
}

export interface MoodleClientOptions {
  baseUrl: string
  secrets: SecretStore
  fetch?: FetchLike
}

export interface MoodleClient {
  readonly baseUrl: string
  /** Signs in and stores only the token. */
  signIn(username: string, password: string): Promise<void>
  isSignedIn(): boolean
  call<T = unknown>(fn: string, params?: Record<string, ParamValue>): Promise<T>
  download(fileUrl: string, dest: string): Promise<void>
}

export function createMoodleClient(options: MoodleClientOptions): MoodleClient {
  const baseUrl = stripSlash(options.baseUrl)
  const base = new URL(baseUrl)
  const doFetch: FetchLike = options.fetch ?? fetch
  const { secrets } = options

  function token(): string {
    const t = secrets.get(MOODLE_TOKEN_SECRET)
    if (t === null) throw new MoodleAuthError('notsignedin', 'Not signed in to Moodle')
    return t
  }

  return {
    baseUrl,
    async signIn(username, password) {
      secrets.set(MOODLE_TOKEN_SECRET, await login(baseUrl, username, password, doFetch))
    },
    isSignedIn: () => secrets.has(MOODLE_TOKEN_SECRET),

    async call<T>(fn: string, params: Record<string, ParamValue> = {}): Promise<T> {
      const body = encodeParams(params)
      body.set('wstoken', token())
      body.set('wsfunction', fn)
      body.set('moodlewsrestformat', 'json')
      const res = await doFetch(`${baseUrl}/webservice/rest/server.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      })
      if (!res.ok) throw new MoodleError('http', `Moodle request ${fn} failed (HTTP ${res.status})`)
      const json = await readJson(res)
      if (isRecord(json) && (typeof json['exception'] === 'string' || typeof json['errorcode'] === 'string')) {
        const code = typeof json['errorcode'] === 'string' ? json['errorcode'] : 'exception'
        const message = typeof json['message'] === 'string' ? json['message'] : 'Moodle error'
        if (code === 'invalidtoken') throw new MoodleAuthError(code, 'Moodle session expired: sign in again')
        throw new MoodleError(code, `${fn}: ${message}`)
      }
      return json as T
    },

    async download(fileUrl, dest) {
      let url: URL
      try {
        url = new URL(fileUrl)
      } catch {
        throw new MoodleError('badurl', 'Invalid file URL')
      }
      if (url.protocol !== base.protocol || url.host !== base.host) {
        throw new MoodleError('foreignhost', `Refusing to download from another host: ${url.host}`)
      }
      const safe = `${url.origin}${url.pathname}`
      url.searchParams.set('token', token())
      const res = await doFetch(url.toString())
      if (!res.ok || !res.body) throw new MoodleError('http', `Download failed (HTTP ${res.status}) for ${safe}`)
      const type = res.headers.get('content-type') ?? ''
      if (type.includes('application/json') && !dest.toLowerCase().endsWith('.json')) {
        throw new MoodleError('downloaderror', `Moodle refused the download of ${safe}`)
      }
      await mkdir(dirname(dest), { recursive: true })
      const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`
      try {
        await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp))
        await rename(tmp, dest)
      } catch (e) {
        await rm(tmp, { force: true })
        throw e
      }
    },
  }
}
