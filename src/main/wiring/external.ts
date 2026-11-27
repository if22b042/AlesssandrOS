import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { parsePayload, type Handle } from './util'

/** Hosts the app may open in the browser (https only). */
export const EXTERNAL_HOSTS: readonly string[] = [
  'mail.google.com',
  'sogo.technikum-wien.at',
  'moodle.technikum-wien.at',
  'www.youtube.com',
  'youtube.com',
  'youtu.be',
  'open-meteo.com',
]

const REFUSED = 'That address is not one this app opens in your browser.'

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/**
 * Returns the normalised address when it may be opened, else null.
 * Allowed: https on an allow-listed host, or exactly the origin (http or https, localhost included) of a registered project.
 */
export function checkExternalUrl(url: string, projectUrls: readonly string[]): string | null {
  const u = parse(url)
  if (u === null || u.username !== '' || u.password !== '') return null
  if (u.protocol === 'https:' && EXTERNAL_HOSTS.includes(u.hostname)) return u.href
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  for (const known of projectUrls) {
    const k = parse(known)
    if ((k?.protocol === 'https:' || k?.protocol === 'http:') && k.origin === u.origin) return u.href
  }
  return null
}

export interface ExternalDeps {
  handle: Handle
  /** Electron `shell.openExternal`. */
  openExternal: (url: string) => Promise<void>
  /** Site addresses of the registered Fabio projects. */
  projectUrls: () => Promise<readonly string[]>
}

const schema = z.strictObject({ url: z.string().min(1).max(2000) })

export function registerExternal({ handle, openExternal, projectUrls }: ExternalDeps): void {
  handle(CHANNELS.external.open, async (payload) => {
    const { url } = parsePayload(CHANNELS.external.open, schema, payload)
    const known = await projectUrls().catch(() => [])
    const safe = checkExternalUrl(url, known)
    if (safe === null) throw new Error(REFUSED)
    await openExternal(safe)
  })
}
