import { execFile as nodeExecFile } from 'node:child_process'
import type { AiLayer, AiRequest, AiResult, AiStatus, AiTaskType, GatedRequest, Provider } from './AiLayer'
import { PrivacyError, ProviderError, ProviderUnavailableError } from './errors'
import { createAiLog } from './log'
import { createPrivacyGate } from './privacyGate'
import { createClaudeCliProvider } from './providers/claudeCli'
import { createOllamaProvider } from './providers/ollama'
import type { Completion, ExecFileFn } from './providers/types'
import { ProviderQueue, type JobOutcome } from './queue'
import { ROUTING, isAiTask } from './routing'

export interface CreateAiLayerOptions {
  /** Current settings (only `localModel` is read, on every call so changes apply immediately). */
  settings: { localModel: string } | (() => { localModel: string })
  /** `<userData>/ai-log.jsonl` */
  logPath: string
  fetch?: typeof fetch
  execFile?: ExecFileFn
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** Overrides env AOS_CLAUDE_PATH. */
  claudePath?: string
  /** Retry delays; default 1, 5, 15, 60 minutes. */
  backoffMs?: number[]
  /** Called when a task that was reported as queued finally finishes. */
  onQueuedResult?: (result: AiResult) => void
}

/** The one task that may use Claude's web search (FR-ORA-41). Every other task runs with no tools at all. */
const WEB_SEARCH_TASKS: ReadonlySet<AiTaskType> = new Set<AiTaskType>(['video-recommendations'])

const defaultSetTimer = (fn: () => void, ms: number): unknown => {
  const t = setTimeout(fn, ms)
  t.unref()
  return t
}

/** The only place providers are constructed. The Claude provider is reachable solely through the privacy gate's output. */
export function createAiLayer(opts: CreateAiLayerOptions): AiLayer {
  const now = opts.now ?? Date.now
  const execFile = opts.execFile ?? (nodeExecFile as unknown as ExecFileFn)
  const model = (): string => (typeof opts.settings === 'function' ? opts.settings() : opts.settings).localModel
  const log = createAiLog(opts.logPath)
  const lastError: Record<Provider, string | undefined> = { local: undefined, claude: undefined }

  /** Records calm status for the UI around every provider call. */
  function track<A extends unknown[]>(provider: Provider, fn: (...a: A) => Promise<Completion>): (...a: A) => Promise<Completion> {
    return async (...a) => {
      try {
        const r = await fn(...a)
        lastError[provider] = undefined
        return r
      } catch (e) {
        if (e instanceof ProviderUnavailableError) lastError[e.provider] = e.message
        throw e
      }
    }
  }

  // Serialise local calls: gate summaries and local tasks share one model.
  let localTail: Promise<unknown> = Promise.resolve()
  const ollama = createOllamaProvider({ model, fetch: opts.fetch ?? fetch, execFile })
  const localComplete = track('local', (prompt: string) => {
    const run = localTail.then(() => ollama.complete(prompt))
    localTail = run.catch(() => undefined)
    return run
  })
  const claude = createClaudeCliProvider({ execFile, claudePath: opts.claudePath })
  const claudeSend = track('claude', (req: GatedRequest) => claude.send(req))
  const gate = createPrivacyGate({ complete: async (p) => localComplete(p) })

  const queueOpts = {
    now,
    setTimer: opts.setTimer ?? defaultSetTimer,
    clearTimer: opts.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout)),
    backoffMs: opts.backoffMs,
    onLateResult: (r: AiResult) => opts.onQueuedResult?.(r),
  }
  const queues: Record<Provider, ProviderQueue<AiResult>> = {
    local: new ProviderQueue<AiResult>(queueOpts),
    claude: new ProviderQueue<AiResult>(queueOpts),
  }

  function makeJob(request: AiRequest, provider: Provider): () => Promise<JobOutcome<AiResult>> {
    let gated: GatedRequest | undefined // summaries are kept across retries so the local model is not asked twice
    return async () => {
      const started = now()
      const record = (ok: boolean, error?: string, c?: Completion): number => {
        const durationMs = now() - started
        log.append({
          time: new Date(now()).toISOString(),
          task: request.task,
          provider,
          durationMs,
          ok,
          error,
          tokensIn: c?.usage?.inputTokens,
          tokensOut: c?.usage?.outputTokens,
        })
        return durationMs
      }
      const fail = (code: string, message: string): JobOutcome<AiResult> => ({
        kind: 'done',
        value: { ok: false, provider, error: message, durationMs: record(false, code) },
      })
      try {
        gated ??= await gate.prepare(request, provider)
        const c =
          provider === 'local'
            ? await localComplete(gated.input)
            : await claudeSend(WEB_SEARCH_TASKS.has(request.task) ? { ...gated, allowWebSearch: true } : gated)
        return { kind: 'done', value: { ok: true, provider, output: c.text, durationMs: record(true, undefined, c) } }
      } catch (e) {
        if (e instanceof ProviderUnavailableError) {
          record(false, 'unavailable')
          return { kind: 'retry', reason: e.message }
        }
        if (e instanceof PrivacyError) return fail('privacy', e.message)
        if (e instanceof ProviderError) return fail(e.code, e.message)
        return fail('internal', 'Unexpected AI error')
      }
    }
  }

  async function submit(request: AiRequest, notBefore: number): Promise<AiResult> {
    const started = now()
    if (!request || !isAiTask(request.task)) return { ok: false, provider: 'local', error: 'Unknown AI task', durationMs: 0 }
    const provider = ROUTING[request.task]
    const settled = await queues[provider].enqueue(makeJob(request, provider), notBefore)
    if (settled.kind === 'done') return settled.value
    return { ok: false, provider, queued: true, error: settled.reason, durationMs: now() - started }
  }

  return {
    run: (request) => submit(request, 0),
    schedule: (request, notBefore) => submit(request, notBefore instanceof Date ? notBefore.getTime() : notBefore),
    status(): AiStatus {
      return {
        local: { queued: queues.local.queued, lastError: lastError.local },
        claude: { queued: queues.claude.queued, lastError: lastError.claude },
      }
    },
  }
}
