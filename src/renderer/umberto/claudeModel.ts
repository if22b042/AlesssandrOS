import type { Depth } from '../../main/umberto/types'
import type { IpcRequest, IpcResponse } from '../../shared/ipc/channels'

/** The slice of `window.aos.invoke` the Claude column needs; injectable so tests can fake it. */
export type Invoke = <C extends 'umberto:ask' | 'umberto:lesson'>(channel: C, payload: IpcRequest<C>) => Promise<IpcResponse<C>>

export const DEPTHS: readonly { value: Depth; label: string }[] = [
  { value: 'quick', label: 'Quick' },
  { value: 'normal', label: 'Normal' },
  { value: 'deep', label: 'Deep' },
]

export const FALLBACK_LINE = 'Using backup model until Claude is back'
export const DIGEST_MISSING_LINE = 'Still reading this lecture. Answers get better in a few minutes.'
export const ASK_ERROR = 'Claude did not answer. Try again in a moment.'
export const LESSON_ERROR = 'The lesson did not load. Try again in a moment.'

export const depthLabel = (d: Depth): string => DEPTHS.find((x) => x.value === d)?.label ?? d

/** Course id of a file: its first two path segments. */
export const courseOf = (path: string): string => path.split('/').slice(0, 2).join('/')

export type Piece = { kind: 'text'; text: string } | { kind: 'page'; page: number; label: string }

/** Splits `[p. 4]` citations out of text. `[<file> p. 4]` is left as plain text for now. */
export function splitCitations(text: string): Piece[] {
  const out: Piece[] = []
  let last = 0
  for (const m of text.matchAll(/\[p\.\s*(\d{1,5})\]/g)) {
    const at = m.index ?? 0
    if (at > last) out.push({ kind: 'text', text: text.slice(last, at) })
    out.push({ kind: 'page', page: Number(m[1]), label: `p. ${m[1]}` })
    last = at + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}

export interface AskInput {
  path: string
  page: number
  selection: string | null
  question: string
  depth: Depth
}

/** The selection is sent only when there is one (the caller passes null once the chip is removed). */
export function askPayload(i: AskInput): IpcRequest<'umberto:ask'> {
  const selection = i.selection?.trim() ?? ''
  return { path: i.path, page: i.page, ...(selection !== '' ? { selection } : {}), question: i.question.trim(), depth: i.depth }
}

export const ask = (invoke: Invoke, input: AskInput) => invoke('umberto:ask', askPayload(input))

/** Lines shown under the column header, in the order they matter. */
export function statusLines(fallback: boolean, digest: string | null): string[] {
  return [...(fallback ? [FALLBACK_LINE] : []), ...(digest === 'missing' ? [DIGEST_MISSING_LINE] : [])]
}

export type Lesson = IpcResponse<'umberto:lesson'>

/** One lesson per file; asking again returns the stored one until `regenerate` is requested. */
export function createLessonCache(invoke: Invoke) {
  const cache = new Map<string, Lesson>()
  return {
    async get(path: string, regenerate = false): Promise<Lesson> {
      const hit = cache.get(path)
      if (hit && !regenerate) return hit
      const lesson = await invoke('umberto:lesson', { path, ...(regenerate ? { regenerate: true } : {}) })
      cache.set(path, lesson)
      return lesson
    },
  }
}
