import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { GatedRequest } from '../../../src/main/ai/AiLayer'
import { ProviderUnavailableError } from '../../../src/main/ai/errors'
import { createOpenCodeProvider, DEFAULT_FALLBACK_MODELS } from '../../../src/main/ai/providers/opencode'
import type { ExecFileCallback, ExecFileFn } from '../../../src/main/ai/providers/types'

/** Synthetic events in the shape `opencode run --format json` prints (one JSON object per line). */
const events = (...texts: string[]): string =>
  [
    { type: 'step_start', part: { type: 'step-start' } },
    ...texts.map((text) => ({ type: 'text', part: { type: 'text', text } })),
    { type: 'step_finish', part: { type: 'step-finish', reason: 'stop' } },
  ]
    .map((e) => JSON.stringify(e))
    .join('\n') + '\n'

interface Call {
  file: string
  args: readonly string[]
  options: { cwd?: string; timeout?: number; shell?: boolean; env?: NodeJS.ProcessEnv }
  promptFile: string
  promptText: string
  cwdListing: string[]
}

function fake(reply: (model: string) => string | Error): { execFile: ExecFileFn; calls: Call[] } {
  const calls: Call[] = []
  const execFile = ((file: string, args: readonly string[], options: Call['options'], cb: ExecFileCallback) => {
    const promptFile = args[args.indexOf('-f') + 1]!
    calls.push({
      file,
      args,
      options,
      promptFile,
      promptText: existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : '',
      cwdListing: options.cwd && existsSync(options.cwd) ? readdirSync(options.cwd) : [],
    })
    const r = reply(args[args.indexOf('-m') + 1]!)
    queueMicrotask(() => (r instanceof Error ? cb(r, '', '') : cb(null, r, '')))
    return { stdin: null }
  }) as ExecFileFn
  return { execFile, calls }
}

const req = (extra: Partial<GatedRequest> = {}): GatedRequest => ({ provider: 'claude', input: 'PROMPT-TEXT', reducedByLocal: false, ...extra })

describe('opencode provider', () => {
  it('writes the prompt to a temp file and runs opencode run read-only with -m <model> -f <file>', async () => {
    const f = fake(() => events('hello'))
    const p = createOpenCodeProvider({ execFile: f.execFile, models: () => ['opencode/hy4-flash-free'], opencodePath: 'oc-test' })
    const res = await p.send(req({ attachments: [{ absPath: 'C:\\nope\\a.pdf', name: 'a.pdf' }] }))
    expect(res).toMatchObject({ text: 'hello', model: 'opencode/hy4-flash-free' })
    const c = f.calls[0]!
    expect(c.file).toBe('oc-test')
    expect(c.args).toEqual([
      'run', '-m', 'opencode/hy4-flash-free', '--standalone', '--agent', 'aos-text', '--archived', '--format', 'json',
      '-f', c.promptFile, 'Follow the attached file.',
    ])
    expect(c.args).not.toContain('--auto')
    expect(c.args).not.toContain('plan')
    // Deny-all config rides in the child env: every agent (also the built-in and sub agents) denies every tool.
    const cfg = JSON.parse(c.options.env!.OPENCODE_CONFIG_CONTENT!) as {
      permission: Record<string, string>
      agent: Record<string, { permission: Record<string, string>; tools?: Record<string, boolean> }>
      share: string
    }
    expect(cfg.permission).toEqual({ '*': 'deny' })
    expect(cfg.share).toBe('disabled')
    for (const name of ['aos-text', 'plan', 'build', 'general', 'explore']) expect(cfg.agent[name]!.permission).toEqual({ '*': 'deny' })
    expect(cfg.agent['aos-text']!.tools).toEqual({ '*': false })
    expect(c.options).toMatchObject({ shell: false, timeout: 170_000 })
    expect(c.promptText).toBe('PROMPT-TEXT')
    // cwd is a fresh folder holding only the prompt file, and everything is gone afterwards.
    expect(c.options.cwd).toMatch(/aos-opencode-/)
    expect(c.cwdListing).toEqual([c.promptFile.split(/[\\/]/).pop()])
    expect(existsSync(c.promptFile)).toBe(false)
    expect(existsSync(c.options.cwd!)).toBe(false)
  })

  it('parses the final text from JSON events (last step, parts joined)', async () => {
    const out = events('thinking out loud') + events('part one ', 'part two')
    const p = createOpenCodeProvider({ execFile: fake(() => out).execFile, models: () => ['m/a'] })
    expect((await p.send(req())).text).toBe('part one part two')
  })

  it('tries the next model on failure or empty output', async () => {
    const f = fake((m) => (m === 'm/a' ? new Error('boom') : m === 'm/b' ? events('  ') : events('third')))
    const p = createOpenCodeProvider({ execFile: f.execFile, models: () => ['m/a', 'm/b', 'm/c'] })
    const res = await p.send(req())
    expect(res).toMatchObject({ text: 'third', model: 'm/c' })
    expect(f.calls).toHaveLength(3)
    for (const c of f.calls) expect(existsSync(c.options.cwd!)).toBe(false)
  })

  it('all models fail: provider unavailable as claude so the queue retries', async () => {
    const p = createOpenCodeProvider({ execFile: fake(() => new Error('x')).execFile, models: () => ['m/a', 'm/b'] })
    const err = await p.send(req()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderUnavailableError)
    expect((err as ProviderUnavailableError).provider).toBe('claude')
    expect((err as Error).message).not.toContain('PROMPT-TEXT')
  })

  it('no models at all is unavailable too', async () => {
    const f = fake(() => events('x'))
    const p = createOpenCodeProvider({ execFile: f.execFile, models: () => [] })
    await expect(p.send(req())).rejects.toBeInstanceOf(ProviderUnavailableError)
    expect(f.calls).toHaveLength(0)
  })

  it('never runs a banned model', async () => {
    const f = fake(() => events('ok'))
    const p = createOpenCodeProvider({ execFile: f.execFile, models: () => ['google/x', 'opencode/big-pickle', 'opencode/beam-free'] })
    await p.send(req())
    expect(f.calls.map((c) => c.args[c.args.indexOf('-m') + 1])).toEqual(['opencode/beam-free'])
  })

  it('defaults', () => {
    expect([...DEFAULT_FALLBACK_MODELS]).toEqual(['opencode/hy4-flash-free', 'opencode/beam-free', 'opencode/iceman-free'])
  })
})
