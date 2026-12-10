import { ProviderError, ProviderUnavailableError } from '../errors'
import type { GatedRequest } from '../AiLayer'
import type { ClaudeProvider, Completion, ExecFileFn } from './types'

import { mkdtempSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Built-in tools Claude must not use in app tasks: text in, text out only. Later tasks (web search) opt in explicitly. */
const NO_TOOLS = 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,NotebookEdit,Task,Agent'
/** Same, with Read allowed: for Umberto calls that read staged course PDFs (still no shell, write or web tools). */
const NO_TOOLS_EXCEPT_READ = NO_TOOLS.replace('Read,', '')
const ATTACHMENT_NAME = /^[\w .()-]{1,120}\.pdf$/
const ATTACHMENT_TIMEOUT_MS = 600_000
/** Same, with WebSearch left out: for the one task that opts in (still no file, shell or fetch tools). */
const NO_TOOLS_EXCEPT_SEARCH = NO_TOOLS.replace('WebSearch,', '')

let sandbox: string | undefined
function sandboxDir(): string {
  sandbox ??= mkdtempSync(join(tmpdir(), 'aos-claude-'))
  return sandbox
}

export interface ClaudeCliOptions {
  execFile: ExecFileFn
  /** Overrides env AOS_CLAUDE_PATH, which overrides `claude` on PATH. */
  claudePath?: string
  timeoutMs?: number
}

interface CliJson {
  is_error?: unknown
  result?: unknown
  usage?: { input_tokens?: unknown; output_tokens?: unknown }
}

/**
 * Claude Code CLI, headless, on the user's own login (BR-12). Built only by createAiLayer (not re-exported from the
 * AI index); its single entry point takes a GatedRequest, i.e. the privacy gate's output.
 * The prompt goes to stdin, never argv; no shell is involved.
 */
export function createClaudeCliProvider(opts: ClaudeCliOptions): ClaudeProvider {
  const timeoutMs = opts.timeoutMs ?? 300_000

  return {
    async send(request: GatedRequest): Promise<Completion> {
      if (request.provider !== 'claude') throw new ProviderError('wrong-provider', 'Request is not for Claude')
      const attachments = request.attachments ?? []
      if (attachments.length === 0) return run(request, undefined)
      for (const a of attachments) {
        if (!ATTACHMENT_NAME.test(a.name)) throw new ProviderError('bad-attachment', 'Attachment name is not allowed')
      }
      // Fresh folder per call holding only read-only copies: Claude can read these PDFs and nothing else local.
      const dir = await mkdtemp(join(tmpdir(), 'aos-study-'))
      try {
        for (const a of attachments) await copyFile(a.absPath, join(dir, a.name))
        return await run(request, dir)
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      }
    },
  }

  function run(request: GatedRequest, stagedDir: string | undefined): Promise<Completion> {
    {
      const file = opts.claudePath ?? process.env.AOS_CLAUDE_PATH ?? 'claude'
      return new Promise<Completion>((resolve, reject) => {
        let child: ReturnType<ExecFileFn>
        try {
          child = opts.execFile(
            file,
            stagedDir
              ? ['-p', '--output-format', 'json', '--allowedTools', 'Read', '--disallowedTools', NO_TOOLS_EXCEPT_READ]
              : request.allowWebSearch === true
                ? ['-p', '--output-format', 'json', '--allowedTools', 'WebSearch', '--disallowedTools', NO_TOOLS_EXCEPT_SEARCH]
                : ['-p', '--output-format', 'json', '--disallowedTools', NO_TOOLS],
            // Empty working directory: even if a tool slipped through, there is nothing local to read (BR-02).
            {
              cwd: stagedDir ?? sandboxDir(),
              timeout: stagedDir ? ATTACHMENT_TIMEOUT_MS : timeoutMs,
              maxBuffer: 16 * 1024 * 1024,
              windowsHide: true,
              shell: false,
            },
            (err, stdout) => {
              if (err && err.code === 'ENOENT') {
                reject(new ProviderUnavailableError('Claude CLI not found', 'claude'))
                return
              }
              if (err && (err.killed || err.signal)) {
                reject(new ProviderError('timeout', 'Claude took too long'))
                return
              }
              let parsed: CliJson | undefined
              try {
                parsed = JSON.parse(stdout) as CliJson
              } catch {
                parsed = undefined
              }
              if (!parsed || typeof parsed !== 'object' || typeof parsed.result !== 'string') {
                reject(new ProviderError(err ? 'cli-failed' : 'bad-output', 'Claude CLI failed or returned an unreadable answer'))
                return
              }
              if (parsed.is_error === true || err) {
                if (/limit/i.test(parsed.result)) reject(new ProviderUnavailableError('Claude usage limit reached, will retry later', 'claude'))
                else if (/log\s?in|not logged|authenticat|api key/i.test(parsed.result)) reject(new ProviderUnavailableError('Claude CLI is not signed in', 'claude'))
                else reject(new ProviderError('cli-failed', 'Claude CLI reported an error'))
                return
              }
              const u = parsed.usage
              resolve({
                text: parsed.result,
                usage: {
                  inputTokens: typeof u?.input_tokens === 'number' ? u.input_tokens : undefined,
                  outputTokens: typeof u?.output_tokens === 'number' ? u.output_tokens : undefined,
                },
              })
            },
          )
        } catch {
          reject(new ProviderUnavailableError('Claude CLI not found', 'claude'))
          return
        }
        const stdin = child.stdin
        if (stdin) {
          stdin.on('error', () => undefined)
          stdin.write(request.input)
          stdin.end()
        }
      })
    }
  }
}
