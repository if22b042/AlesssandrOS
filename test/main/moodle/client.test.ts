import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MoodleAuthError, MoodleError, createMoodleClient, encodeParams, login, type FetchLike } from '../../../src/main/moodle/client'
import type { SecretStore } from '../../../src/main/secrets'

const BASE = 'https://moodle.example.test'

function memorySecrets(initial: Record<string, string> = {}): SecretStore {
  const m = new Map(Object.entries(initial))
  return { set: (k, v) => void m.set(k, v), get: (k) => m.get(k) ?? null, delete: (k) => void m.delete(k), has: (k) => m.has(k) }
}

interface Call {
  url: string
  init?: RequestInit
}
function fakeFetch(respond: (url: string, init?: RequestInit) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init })
      return Promise.resolve(respond(url, init))
    },
  }
}
const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

describe('login', () => {
  it('posts credentials in the body only, never in the URL', async () => {
    const f = fakeFetch(() => json({ token: 'tok123' }))
    const token = await login(BASE + '/', 'alice', 'p@ss word&=', f.fetch)
    expect(token).toBe('tok123')
    const call = f.calls[0]!
    expect(call.url).toBe(`${BASE}/login/token.php`)
    expect(call.url).not.toContain('alice')
    expect(call.url).not.toContain('p@ss')
    expect(call.init?.method).toBe('POST')
    const body = new URLSearchParams(String(call.init?.body))
    expect(body.get('username')).toBe('alice')
    expect(body.get('password')).toBe('p@ss word&=')
    expect(body.get('service')).toBe('moodle_mobile_app')
  })

  it('maps a failed login to MoodleAuthError without echoing the password', async () => {
    const f = fakeFetch(() => json({ error: 'Invalid login', errorcode: 'invalidlogin' }))
    const err = await login(BASE, 'alice', 'hunter2', f.fetch).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(MoodleAuthError)
    expect(String(err)).not.toContain('hunter2')
  })

  it('signIn stores only the token', async () => {
    const secrets = memorySecrets()
    const f = fakeFetch(() => json({ token: 'tok123' }))
    await createMoodleClient({ baseUrl: BASE, secrets, fetch: f.fetch }).signIn('alice', 'hunter2')
    expect(secrets.get('moodle.token')).toBe('tok123')
    expect(secrets.has('moodle.password')).toBe(false)
  })
})

describe('call', () => {
  it('encodes arrays and nested params Moodle style', () => {
    const p = encodeParams({ courseids: [4, 7], flag: true, o: { a: [{ b: 'x' }] } })
    expect(p.get('courseids[0]')).toBe('4')
    expect(p.get('courseids[1]')).toBe('7')
    expect(p.get('flag')).toBe('1')
    expect(p.get('o[a][0][b]')).toBe('x')
  })

  it('posts token, function and format in the body', async () => {
    const f = fakeFetch(() => json({ userid: 5 }))
    const client = createMoodleClient({ baseUrl: BASE, secrets: memorySecrets({ 'moodle.token': 'tok' }), fetch: f.fetch })
    await expect(client.call('core_webservice_get_site_info', { courseids: [1, 2] })).resolves.toEqual({ userid: 5 })
    const c = f.calls[0]!
    expect(c.url).toBe(`${BASE}/webservice/rest/server.php`)
    expect(c.url).not.toContain('tok')
    const body = new URLSearchParams(String(c.init?.body))
    expect(body.get('wstoken')).toBe('tok')
    expect(body.get('wsfunction')).toBe('core_webservice_get_site_info')
    expect(body.get('moodlewsrestformat')).toBe('json')
    expect(body.get('courseids[1]')).toBe('2')
  })

  it('maps Moodle errors to MoodleError and invalidtoken to MoodleAuthError', async () => {
    const secrets = memorySecrets({ 'moodle.token': 'tok' })
    const generic = createMoodleClient({
      baseUrl: BASE,
      secrets,
      fetch: fakeFetch(() => json({ exception: 'moodle_exception', errorcode: 'nopermission', message: 'No permission' })).fetch,
    })
    const e1 = await generic.call('x').catch((e: unknown) => e)
    expect(e1).toBeInstanceOf(MoodleError)
    expect(e1).not.toBeInstanceOf(MoodleAuthError)
    expect((e1 as MoodleError).errorcode).toBe('nopermission')

    const invalid = createMoodleClient({
      baseUrl: BASE,
      secrets,
      fetch: fakeFetch(() => json({ exception: 'moodle_exception', errorcode: 'invalidtoken', message: 'Invalid token' })).fetch,
    })
    const e2 = await invalid.call('x').catch((e: unknown) => e)
    expect(e2).toBeInstanceOf(MoodleAuthError)
    expect(String(e2)).not.toContain('tok"')
  })

  it('requires being signed in', async () => {
    const client = createMoodleClient({ baseUrl: BASE, secrets: memorySecrets(), fetch: fakeFetch(() => json({})).fetch })
    await expect(client.call('x')).rejects.toBeInstanceOf(MoodleAuthError)
  })
})

describe('download', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'moodle-dl-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('adds the token for the Moodle host and writes atomically', async () => {
    const f = fakeFetch(() => new Response('PDFDATA', { headers: { 'content-type': 'application/pdf' } }))
    const client = createMoodleClient({ baseUrl: BASE, secrets: memorySecrets({ 'moodle.token': 'tok' }), fetch: f.fetch })
    const dest = join(dir, 'sub', 'a.pdf')
    await client.download(`${BASE}/webservice/pluginfile.php/1/x/a.pdf?forcedownload=1`, dest)
    const url = new URL(f.calls[0]!.url)
    expect(url.searchParams.get('token')).toBe('tok')
    expect(url.searchParams.get('forcedownload')).toBe('1')
    expect(readFileSync(dest, 'utf8')).toBe('PDFDATA')
    expect(readdirSync(join(dir, 'sub'))).toEqual(['a.pdf'])
  })

  it('rejects other hosts without sending any request', async () => {
    const f = fakeFetch(() => new Response('x'))
    const client = createMoodleClient({ baseUrl: BASE, secrets: memorySecrets({ 'moodle.token': 'tok' }), fetch: f.fetch })
    await expect(client.download('https://evil.example.test/a.pdf', join(dir, 'a.pdf'))).rejects.toMatchObject({ errorcode: 'foreignhost' })
    await expect(client.download('http://moodle.example.test/a.pdf', join(dir, 'a.pdf'))).rejects.toMatchObject({ errorcode: 'foreignhost' })
    expect(f.calls).toHaveLength(0)
  })

  it('leaves no partial file and no token in errors on failure', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('partial'))
        c.error(new Error('boom'))
      },
    })
    const f = fakeFetch(() => new Response(stream))
    const client = createMoodleClient({ baseUrl: BASE, secrets: memorySecrets({ 'moodle.token': 'tok' }), fetch: f.fetch })
    const dest = join(dir, 'a.pdf')
    await expect(client.download(`${BASE}/pluginfile.php/a.pdf`, dest)).rejects.toThrow()
    expect(existsSync(dest)).toBe(false)
    expect(readdirSync(dir)).toEqual([])

    const bad = createMoodleClient({
      baseUrl: BASE,
      secrets: memorySecrets({ 'moodle.token': 'tok' }),
      fetch: fakeFetch(() => new Response('nope', { status: 403 })).fetch,
    })
    const err = await bad.download(`${BASE}/pluginfile.php/a.pdf?x=1`, dest).catch((e: unknown) => e)
    expect(String(err)).not.toContain('token=')
    expect(String(err)).not.toContain('tok')
  })

  it('refuses a Moodle JSON error body saved as a file', async () => {
    const f = fakeFetch(() => json({ error: 'Invalid token', errorcode: 'invalidtoken' }))
    const client = createMoodleClient({ baseUrl: BASE, secrets: memorySecrets({ 'moodle.token': 'tok' }), fetch: f.fetch })
    await expect(client.download(`${BASE}/pluginfile.php/a.pdf`, join(dir, 'a.pdf'))).rejects.toBeInstanceOf(MoodleError)
    expect(existsSync(join(dir, 'a.pdf'))).toBe(false)
  })
})
