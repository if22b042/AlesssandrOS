import type { z } from 'zod'
import type { IpcChannel, IpcResponse } from '../../shared/ipc/channels'

/** The registration function of `../ipc.ts`, but with an untrusted (unknown) payload. Injected so tests need no Electron. */
export type Handle = <C extends IpcChannel>(
  channel: C,
  fn: (payload: unknown) => Promise<IpcResponse<C>> | IpcResponse<C>,
) => void

/**
 * Validates an untrusted payload. The error names the channel and the failing fields, never values
 * (payloads may carry passwords).
 */
export function parsePayload<S extends z.ZodType>(channel: string, schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload)
  if (result.success) return result.data
  const detail = result.error.issues
    .map((i) => {
      const where = i.path.join('.') || 'payload'
      const keys = i.code === 'unrecognized_keys' ? ` ${i.keys.join(',')}` : ''
      return `${where}: ${i.code}${keys}`
    })
    .join('; ')
  throw new Error(`${channel}: invalid request (${detail})`)
}

/** Short, secret-free message for an unknown error. */
export function calmMessage(e: unknown, secrets: readonly string[] = []): string {
  let text = e instanceof Error ? e.message : 'unknown error'
  for (const s of secrets) if (s !== '') text = text.split(s).join('***')
  return text.slice(0, 160)
}

/** Vienna wall-clock HH:MM of an instant. */
export function viennaTime(iso: string | Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(
    typeof iso === 'string' ? new Date(iso) : iso,
  )
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '00'
  return `${get('hour')}:${get('minute')}`
}

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Vienna calendar date YYYY-MM-DD of an instant. */
export const viennaDay = (iso: string | Date): string => dateFmt.format(typeof iso === 'string' ? new Date(iso) : iso)

/** Atomic text write (temp file + rename), creating the folder. */
export async function writeFileAtomic(path: string, text: string): Promise<void> {
  const { mkdir, rename, writeFile } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, path)
}

export async function readFileOrNull(path: string): Promise<string | null> {
  const { readFile } = await import('node:fs/promises')
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}
