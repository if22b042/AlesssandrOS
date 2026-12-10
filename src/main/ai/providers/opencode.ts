import { ProviderUnavailableError } from '../errors'
import type { GatedRequest } from '../AiLayer'
import type { Completion, ExecFileFn } from './types'

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_FALLBACK_MODELS = ['opencode/hy4-flash-free', 'opencode/beam-free', 'opencode/iceman-free'] as const

/** Never run (user decision 2026-11-26 and smoke tests): all Gemini, big-pickle, and the models that failed. */
const BANNED_EXACT = new Set([
  'opencode/big-pickle',
  'opencode/flint-40b-free',
  'opencode/tidepool-alpha-free',
  'opencode/nemotron-3.5-lightning-free',
])
const isBanned = (model: string): boolean => model.startsWith('google/') || BANNED_EXACT.has(model)

/**
 * Deny-all OpenCode config, passed through the child env (OPENCODE_CONFIG_CONTENT). The built-in `plan` agent is NOT
 * read-only (it allows shell, any read, web, subagents), so we run our own `aos-text` agent and also deny every tool for
 * the built-in agents (incl. subagents). Verified with `opencode debug agents`: every agent ends in `* deny`.
 */
export const OPENCODE_AGENT = 'aos-text'
export const OPENCODE_DENY_ALL_CONFIG = JSON.stringify({
  permission: { '*': 'deny' },
  agent: {
    [OPENCODE_AGENT]: {
      mode: 'primary',
      description: 'text only',
      prompt: 'Answer in plain text only. You have no tools.',
      permission: { '*': 'deny' },
      tools: { '*': false },
    },
    plan: { permission: { '*': 'deny' } },
    build: { permission: { '*': 'deny' } },
    general: { permission: { '*': 'deny' } },
    explore: { permission: { '*': 'deny' } },
  },
  share: 'disabled',
  mcp: {},
})

export interface OpenCodeOptions {
  execFile: ExecFileFn
  /** Models to try, in order. Called per request so the setting can change at runtime. */
  models: () => string[]
  /** Overrides env AOS_OPENCODE_PATH, which overrides `opencode` on PATH. */
  opencodePath?: string
  timeoutMs?: number
}

/** Final assistant text of `opencode run --format json`: the text parts after the last step start, joined. */
function parseText(stdout: string): string {
  let parts: string[] = []
  for (const line of stdout.split('\n')) {
    const t = line.trim()
    if (!t.startsWith('{')) continue
    let ev: { type?: unknown; part?: { text?: unknown } }
    try {
      ev = JSON.parse(t) as typeof ev
    } catch {
      continue
    }
    if (ev.type === 'step_start') parts = []
    else if (ev.type === 'text' && typeof ev.part?.text === 'string') parts.push(ev.part.text)
  }
  return parts.join('')
}

/**
 * OpenCode CLI as the Umberto fallback when Claude credits run out. Text only: attachments are ignored. OpenCode is an
 * agent with tools, so every call runs a standalone, deny-all-tools agent in a fresh folder that holds just the prompt file.
 * Takes a GatedRequest (the privacy gate's output); free models may train on prompts, so the gate decides what arrives.
 */
export function createOpenCodeProvider(opts: OpenCodeOptions): {
  send(req: GatedRequest): Promise<Completion & { model: string }>
} {
  const timeout = opts.timeoutMs ?? 170_000

  return {
    async send(request) {
      const file = opts.opencodePath ?? process.env.AOS_OPENCODE_PATH ?? 'opencode'
      for (const model of opts.models().filter((m) => !isBanned(m))) {
        const dir = await mkdtemp(join(tmpdir(), 'aos-opencode-'))
        try {
          const promptFile = join(dir, 'prompt.md')
          await writeFile(promptFile, request.input, 'utf8')
          const stdout = await run(file, model, promptFile, dir)
          const text = stdout === undefined ? '' : parseText(stdout).trim()
          if (text) return { text, model }
        } finally {
          await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
        }
      }
      throw new ProviderUnavailableError('Fallback models are not available right now', 'claude')
    },
  }

  /** Resolves with stdout, or undefined on any failure (the caller moves on to the next model). */
  function run(file: string, model: string, promptFile: string, cwd: string): Promise<string | undefined> {
    return new Promise((resolve) => {
      try {
        opts.execFile(
          file,
          ['run', '-m', model, '--standalone', '--agent', OPENCODE_AGENT, '--archived', '--format', 'json', '-f', promptFile, 'Follow the attached file.'],
          {
            cwd,
            env: { ...process.env, OPENCODE_CONFIG_CONTENT: OPENCODE_DENY_ALL_CONFIG },
            timeout,
            maxBuffer: 16 * 1024 * 1024,
            windowsHide: true,
            shell: false,
          },
          (err, stdout) => resolve(err ? undefined : stdout),
        )
      } catch {
        resolve(undefined)
      }
    })
  }
}
