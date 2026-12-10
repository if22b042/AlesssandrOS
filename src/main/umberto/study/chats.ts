import { access, rename } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { readFileOrNull, writeFileAtomic } from '../../wiring/util'
import { resolveInUni } from '../paths'

export type Depth = 'quick' | 'normal' | 'deep'

export interface ChatTurn {
  at: string
  role: 'user' | 'assistant'
  text: string
  page?: number
  file?: string
  depth?: Depth
  provider?: string
}

/** `summarisedUntil` is the number of turns (from the start of `turns`) already covered by `summary`. */
export interface ChatLog {
  summary: string
  summarisedUntil: number
  turns: ChatTurn[]
}

const RECENT_TURNS = 10

const turnSchema = z.object({
  at: z.string(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  page: z.number().int().optional(),
  file: z.string().optional(),
  depth: z.enum(['quick', 'normal', 'deep']).optional(),
  provider: z.string().optional(),
})

const logSchema = z
  .object({
    summary: z.string(),
    summarisedUntil: z.number().int().nonnegative(),
    turns: z.array(turnSchema),
  })
  .refine((log) => log.summarisedUntil <= log.turns.length, { message: 'summarisedUntil beyond turns' })

const emptyLog = (): ChatLog => ({ summary: '', summarisedUntil: 0, turns: [] })

/** Returns a new log with the turn appended; the input is not changed. */
export function appendTurn(log: ChatLog, turn: ChatTurn): ChatLog {
  return { ...log, turns: [...log.turns, turn] }
}

/** The summary plus the last 10 turns, for the prompt. */
export function historyForPrompt(log: ChatLog): { summary: string; recent: ChatTurn[] } {
  return { summary: log.summary, recent: log.turns.slice(-RECENT_TURNS) }
}

/** True when more than 10 turns are not yet covered by the summary. */
export function needsSummary(log: ChatLog): boolean {
  return log.turns.length - log.summarisedUntil > RECENT_TURNS
}

/** Parses and validates chat file text; null when it is not a valid log. */
function parseLog(text: string): ChatLog | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = logSchema.safeParse(json)
  return parsed.success ? parsed.data : null
}

/** Reads a chat file (path relative to `uni/`). Missing, unreadable or invalid files give an empty log; the file is not touched. */
export async function readChat(dataRoot: string, path: string): Promise<ChatLog> {
  const text = await readFileOrNull(resolveInUni(dataRoot, path))
  if (text === null) return emptyLog()
  return parseLog(text) ?? emptyLog()
}

/** `YYYYMMDD-HHmmss` (UTC) of an instant, for file names. */
function stamp(d: Date): string {
  const iso = d.toISOString()
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`
}

/** `<name>.corrupt-<stamp>.json` next to the file, with `-2`, `-3`, ... if that name is taken. */
async function corruptPath(abs: string, now: Date): Promise<string> {
  const base = basename(abs).replace(/\.json$/, '')
  const dir = dirname(abs)
  let name = `${base}.corrupt-${stamp(now)}.json`
  for (let n = 2; ; n++) {
    try {
      await access(join(dir, name))
      name = `${base}.corrupt-${stamp(now)}-${n}.json`
    } catch {
      return join(dir, name)
    }
  }
}

/**
 * Atomically writes a chat file (path relative to `uni/`), creating its folder. If the file already exists but is not a
 * valid log, it is first renamed aside as `<name>.corrupt-<stamp>.json` so its contents are never overwritten.
 */
export async function writeChat(dataRoot: string, path: string, log: ChatLog, now: () => Date = () => new Date()): Promise<void> {
  const abs = resolveInUni(dataRoot, path)
  const existing = await readFileOrNull(abs)
  if (existing !== null && parseLog(existing) === null) {
    await rename(abs, await corruptPath(abs, now()))
  }
  await writeFileAtomic(abs, `${JSON.stringify(log, null, 2)}\n`)
}
