import { execFile as nodeExecFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AiLayer, AiRequest, AiResult, AiStatus, AiTaskType, GatedRequest, Provider } from './AiLayer'
import { PrivacyError, ProviderError, ProviderUnavailableError } from './errors'
import { createAiLog } from './log'
import { createPrivacyGate } from './privacyGate'
import { createClaudeCliProvider } from './providers/claudeCli'
import { DEFAULT_FALLBACK_MODELS, createOpenCodeProvider } from './providers/opencode'
import { createOllamaProvider } from './providers/ollama'
import type { Completion, ExecFileFn } from './providers/types'
import { ProviderQueue, type JobOutcome } from './queue'
import { ROUTING, UMBERTO_TASKS, isAiTask } from './routing'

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
  /** Overrides env AOS_OPENCODE_PATH (see resolveOpenCodePath). */
  opencodePath?: string
  /** OpenCode models for the Umberto fallback, tried in order; default DEFAULT_FALLBACK_MODELS. */
  fallbackModels?: () => string[]
  /** Removes the staged-PDF folder of a Claude call; test hook, defaults to a recursive rm. */
  removeDir?: (dir: string) => Promise<void>
  /** Called when a task that was reported as queued finally finishes. */
  onQueuedResult?: (result: AiResult) => void
}

/** The one task that may use Claude's web search (FR-ORA-41). Every other task runs with no tools at all. */
const WEB_SEARCH_TASKS: ReadonlySet<AiTaskType> = new Set<AiTaskType>(['video-recommendations'])

const FALLBACK_PROBE_MS = 3_600_000
const FALLBACK_NOTE = '(Page images unavailable: working from text.)'

/**
 * Where to run OpenCode: option, then env AOS_OPENCODE_PATH, then (win32 only) the npm-installed exe when it exists,
 * else `opencode` on PATH. The npm `.cmd` shim cannot be run without a shell, and we never use one.
 */
export function resolveOpenCodePath(
  o: {
    option?: string
    env?: NodeJS.ProcessEnv
    platform?: NodeJS.Platform
    exists?: (path: string) => boolean
  } = {},
): string {
  const env = o.env ?? process.env
  if (o.option) return o.option
  if (env.AOS_OPENCODE_PATH) return env.AOS_OPENCODE_PATH
  if ((o.platform ?? process.platform) === 'win32' && env.APPDATA) {
    const exe = join(env.APPDATA, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe')
    if ((o.exists ?? existsSync)(exe)) return exe
  }
  return 'opencode'
}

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
  const lastError: Partial<Record<Provider, string>> = {}
  /** Umberto fallback: while active (and before `probeAt`) Umberto tasks skip Claude. */
  const fallback: { active: boolean; since?: string; probeAt: number } = {
    active: false,
    probeAt: 0,
  }
  let claudeTask: AiTaskType = 'umberto-digest' // task of the running Claude call, for the cleanup log entry

  /** Records calm status for the UI around every provider call. */
  function track<A extends unknown[], C extends Completion>(provider: Provider, fn: (...a: A) => Promise<C>): (...a: A) => Promise<C> {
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
  const claude = createClaudeCliProvider({
    execFile,
    claudePath: opts.claudePath,
    removeDir: opts.removeDir,
    onCleanupError: (code) =>
      log.append({
        time: new Date(now()).toISOString(),
        task: claudeTask,
        provider: 'claude',
        ok: false,
        error: code,
        durationMs: 0,
      }),
  })
  const claudeSend = track('claude', (req: GatedRequest) => claude.send(req))
  const opencode = createOpenCodeProvider({
    execFile,
    models: opts.fallbackModels ?? (() => [...DEFAULT_FALLBACK_MODELS]),
    opencodePath: resolveOpenCodePath({ option: opts.opencodePath }),
  })
  const opencodeSend = track('opencode', (req: GatedRequest) => opencode.send(req))
  const gate = createPrivacyGate({ complete: async (p) => localComplete(p) })

  const queueOpts = {
    now,
    setTimer: opts.setTimer ?? defaultSetTimer,
    clearTimer: opts.clearTimer ?? ((h: unknown) => clearTimeout(h as NodeJS.Timeout)),
    backoffMs: opts.backoffMs,
    onLateResult: (r: AiResult) => opts.onQueuedResult?.(r),
  }
  const queues: Record<'local' | 'claude', ProviderQueue<AiResult>> = {
    local: new ProviderQueue<AiResult>(queueOpts),
    claude: new ProviderQueue<AiResult>(queueOpts),
  }

  function makeJob(request: AiRequest, provider: 'local' | 'claude'): () => Promise<JobOutcome<AiResult>> {
    let gated: GatedRequest | undefined // summaries are kept across retries so the local model is not asked twice
    return async () => {
      const started = now()
      const record = (ok: boolean, error?: string, c?: Completion, as: Provider = provider, model?: string): number => {
        const durationMs = now() - started
        log.append({
          time: new Date(now()).toISOString(),
          task: request.task,
          provider: as,
          durationMs,
          ok,
          error,
          model,
          tokensIn: c?.usage?.inputTokens,
          tokensOut: c?.usage?.outputTokens,
        })
        return durationMs
      }
      const fail = (code: string, message: string): JobOutcome<AiResult> => ({
        kind: 'done',
        value: {
          ok: false,
          provider,
          error: message,
          durationMs: record(false, code),
        },
      })
      try {
        gated ??= await gate.prepare(request, provider)
        const umberto = provider === 'claude' && UMBERTO_TASKS.has(request.task)
        // Text-only fallback: same gated input (already reduced by the gate), no attachments, plus a one-line note.
        const viaOpenCode = async (g: GatedRequest): Promise<JobOutcome<AiResult>> => {
          // Neutral summaries of private parts may go to Claude only (BR-02), never to free models: wait for Claude.
          if (g.reducedByLocal) throw new ProviderUnavailableError('Claude is not available right now', 'claude')
          const note = g.attachments?.length ? `\n\n${FALLBACK_NOTE}` : ''
          const c = await opencodeSend({
            provider: 'opencode',
            input: g.input + note,
            reducedByLocal: false,
          })
          return {
            kind: 'done',
            value: {
              ok: true,
              provider: 'opencode',
              model: c.model,
              output: c.text,
              durationMs: record(true, undefined, c, 'opencode', c.model),
            },
          }
        }
        if (umberto && fallback.active && now() < fallback.probeAt && !gated.reducedByLocal) return await viaOpenCode(gated)
        let c: Completion
        if (provider === 'local') c = await localComplete(gated.input)
        else {
          claudeTask = request.task
          try {
            c = await claudeSend(WEB_SEARCH_TASKS.has(request.task) ? { ...gated, allowWebSearch: true } : gated)
          } catch (e) {
            if (umberto && e instanceof ProviderUnavailableError && e.reason === 'limit') {
              record(false, 'limit')
              if (!fallback.active) {
                fallback.active = true
                fallback.since = new Date(now()).toISOString()
              }
              fallback.probeAt = now() + FALLBACK_PROBE_MS
              return await viaOpenCode(gated)
            }
            throw e
          }
          if (umberto) fallback.active = false
        }
        return {
          kind: 'done',
          value: {
            ok: true,
            provider,
            output: c.text,
            durationMs: record(true, undefined, c),
          },
        }
      } catch (e) {
        if (e instanceof ProviderUnavailableError) {
          record(false, 'unavailable')
          if (request.retry === false) return { kind: 'done', value: { ok: false, provider, error: e.message, durationMs: now() - started } }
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
    const provider = ROUTING[request.task] as 'local' | 'claude'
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
        fallback: {
          active: fallback.active,
          ...(fallback.active && fallback.since ? { since: fallback.since } : {}),
        },
      }
    },
  }
}
