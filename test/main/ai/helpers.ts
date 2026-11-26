import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExecFileCallback, ExecFileFn } from '../../../src/main/ai/providers/types'

/** Synthetic private text (no real data) with an e-mail, a phone number and a URL. */
export const PRIVATE_TEXT =
  'Today I felt thoroughly anxious about the meeting with Quasimodo Fenwick and could not sleep properly at all, ' +
  'so please call me on +43 660 1234567 or write to fenwick.test@example.invalid and see https://private.example.invalid/notes/42 for details.'

export const NEUTRAL = 'A reflective entry about worry, poor rest and an upcoming conversation.'

export async function tmpLog(): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'aos-ai-'))
  return join(dir, 'ai-log.jsonl')
}

export async function readLog(path: string, minLines = 1): Promise<string> {
  for (let i = 0; i < 200; i++) {
    try {
      const s = await fs.readFile(path, 'utf8')
      if (s.trim().split('\n').length >= minLines) return s
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 10))
  }
  return ''
}

/** Words of `text` lowercased, punctuation stripped. */
function words(t: string): string[] {
  return t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
}

/** True if `haystack` contains any run of >= n consecutive words of `source`. */
export function sharesRun(source: string, haystack: string, n = 6): boolean {
  const s = words(source)
  const h = ` ${words(haystack).join(' ')} `
  for (let i = 0; i + n <= s.length; i++) if (h.includes(` ${s.slice(i, i + n).join(' ')} `)) return true
  return false
}

export interface Fakes {
  fetch: typeof fetch
  execFile: ExecFileFn
  /** Prompts sent to the local model. */
  localPrompts: string[]
  /** Calls to the claude CLI: argv and what was written to stdin. */
  claudeCalls: { file: string; args: readonly string[]; stdin: string }[]
  mode: { local: 'up' | 'down' | 'model-missing'; claude: 'up' | 'missing' | 'limit'; ollamaInstalled: boolean }
  /** Maps a local prompt to the reply (default: NEUTRAL). */
  localReply: (prompt: string, call: number) => string
  claudeReply: (stdin: string) => string
}

export function makeFakes(): Fakes {
  const f: Fakes = {
    localPrompts: [],
    claudeCalls: [],
    mode: { local: 'up', claude: 'up', ollamaInstalled: true },
    localReply: () => NEUTRAL,
    claudeReply: () => 'claude says ok',
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      if (f.mode.local === 'down') throw new TypeError('fetch failed')
      const u = String(url)
      if (u.endsWith('/api/tags')) {
        const names = f.mode.local === 'model-missing' ? [] : ['qwen3:8b']
        return new Response(JSON.stringify({ models: names.map((name) => ({ name })) }), { status: 200 })
      }
      if (f.mode.local === 'model-missing') return new Response('{"error":"model not found"}', { status: 404 })
      const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] }
      const prompt = body.messages[0]?.content ?? ''
      f.localPrompts.push(prompt)
      return new Response(JSON.stringify({ message: { content: f.localReply(prompt, f.localPrompts.length) } }), { status: 200 })
    }) as typeof fetch,
    execFile: ((file: string, args: readonly string[], _o: unknown, cb: ExecFileCallback) => {
      let stdin = ''
      return {
        stdin: {
          write(c: string) {
            stdin += c
          },
          on() {},
          end() {
            queueMicrotask(() => {
              if (file === 'ollama') {
                if (f.mode.ollamaInstalled) cb(null, 'ollama version 0.0.0', '')
                else cb(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '', '')
                return
              }
              f.claudeCalls.push({ file, args, stdin })
              if (f.mode.claude === 'missing') cb(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '', '')
              else if (f.mode.claude === 'limit')
                cb(null, JSON.stringify({ type: 'result', is_error: true, result: 'Claude usage limit reached' }), '')
              else
                cb(
                  null,
                  JSON.stringify({ type: 'result', is_error: false, result: f.claudeReply(stdin), usage: { input_tokens: 11, output_tokens: 7 } }),
                  '',
                )
            })
          },
        },
      }
    }) as ExecFileFn,
  }
  return f
}
