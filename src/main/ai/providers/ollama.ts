import { ProviderError, ProviderUnavailableError } from '../errors'
import type { Completion, ExecFileFn, LocalHealth, LocalProvider } from './types'

export interface OllamaOptions {
  model: () => string
  fetch: typeof fetch
  execFile: ExecFileFn
  baseUrl?: string
  timeoutMs?: number
}

const DEFAULT_URL = 'http://127.0.0.1:11434'

/** Qwen3-style models may prefix a reasoning block. */
function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}

export function createOllamaProvider(opts: OllamaOptions): LocalProvider {
  const base = opts.baseUrl ?? DEFAULT_URL
  const timeoutMs = opts.timeoutMs ?? 120_000

  /** Distinguishes "not installed" from "not running" by probing the CLI. */
  function probeInstalled(): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const child = opts.execFile('ollama', ['--version'], { timeout: 5000, maxBuffer: 1 << 16, windowsHide: true, shell: false }, (err) =>
          resolve(!(err && err.code === 'ENOENT')),
        )
        child.stdin?.on('error', () => undefined)
        child.stdin?.end()
      } catch {
        resolve(false)
      }
    })
  }

  async function unreachable(): Promise<{ error: ProviderUnavailableError; installed: boolean }> {
    const installed = await probeInstalled()
    const message = installed ? 'Local model is not running (start Ollama)' : 'Ollama is not installed (not found on PATH)'
    return { error: new ProviderUnavailableError(message, 'local'), installed }
  }

  const missingModel = (model: string): ProviderUnavailableError =>
    new ProviderUnavailableError(`Local model "${model}" is not installed (ollama pull ${model})`, 'local')

  return {
    async complete(prompt: string): Promise<Completion> {
      const model = opts.model()
      let res: Response
      try {
        res = await opts.fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: prompt }] }),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (e) {
        if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
          throw new ProviderError('timeout', 'Local model took too long')
        }
        throw (await unreachable()).error
      }
      if (res.status === 404) throw missingModel(model)
      if (!res.ok) throw new ProviderError('local-http', `Local model returned an error (${res.status})`)
      let data: unknown
      try {
        data = await res.json()
      } catch {
        throw new ProviderError('bad-output', 'Local model returned an unreadable answer')
      }
      const content = (data as { message?: { content?: unknown } } | null)?.message?.content
      if (typeof content !== 'string') throw new ProviderError('bad-output', 'Local model returned an unreadable answer')
      const d = data as { prompt_eval_count?: number; eval_count?: number }
      return { text: stripThinking(content), usage: { inputTokens: d.prompt_eval_count, outputTokens: d.eval_count } }
    },

    async health(): Promise<LocalHealth> {
      const model = opts.model()
      let res: Response
      try {
        res = await opts.fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) })
      } catch {
        const { error, installed } = await unreachable()
        return { ok: false, reason: installed ? 'not-running' : 'not-installed', message: error.message }
      }
      if (!res.ok) return { ok: false, reason: 'not-running', message: 'Local model is not running (start Ollama)' }
      let names: string[] = []
      try {
        const data = (await res.json()) as { models?: { name?: unknown }[] }
        names = (data.models ?? []).map((m) => String(m.name))
      } catch {
        /* treated as no models */
      }
      const wanted = model.includes(':') ? model : `${model}:latest`
      if (!names.includes(wanted)) return { ok: false, reason: 'model-missing', message: missingModel(model).message }
      return { ok: true }
    },
  }
}
