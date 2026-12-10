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

const EMPTY: ChatLog = { summary: '', summarisedUntil: 0, turns: [] }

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

/** Reads a chat file (path relative to `uni/`). Missing, unreadable or invalid files give an empty log; the file is not touched. */
export async function readChat(dataRoot: string, path: string): Promise<ChatLog> {
  const abs = resolveInUni(dataRoot, path)
  const text = await readFileOrNull(abs)
  if (text === null) return { ...EMPTY, turns: [] }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ...EMPTY, turns: [] }
  }
  const parsed = logSchema.safeParse(json)
  return parsed.success ? parsed.data : { ...EMPTY, turns: [] }
}

/** Atomically writes a chat file (path relative to `uni/`), creating its folder. */
export async function writeChat(dataRoot: string, path: string, log: ChatLog): Promise<void> {
  const abs = resolveInUni(dataRoot, path)
  await writeFileAtomic(abs, `${JSON.stringify(log, null, 2)}\n`)
}
